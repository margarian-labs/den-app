//! Den's hook server: Claude Code's `http` hooks post here. It only observes and always answers an empty 2xx.

use std::convert::Infallible;
use std::net::{Ipv4Addr, TcpListener as StdListener};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::{BodyExt, Empty, LengthLimitError, Limited};
use hyper::body::Incoming;
use hyper::header::{CONTENT_LENGTH, HOST, ORIGIN};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::api::TerminalId;

/// The largest request body the server reads.
pub const MAX_BODY_BYTES: usize = 1024 * 1024;
const MAX_EVENT_LEN: usize = 64;
const IDLE_TIMEOUT: Duration = Duration::from_secs(10);
const TOKEN_HEADER: &str = "x-den-token";

/// One hook event as Claude Code posted it.
#[derive(Clone, Debug)]
pub struct HookMessage {
    pub terminal: TerminalId,
    /// The event name from the path, e.g. "PreToolUse".
    pub event: String,
    pub body: serde_json::Value,
}

type OnMessage = Arc<dyn Fn(HookMessage) + Send + Sync + 'static>;

struct Context {
    on_message: OnMessage,
    host: String,
    token: String,
}

/// A loopback HTTP server on a thread of its own. Dropping it stops the thread.
pub struct HookServer {
    port: u16,
    token: String,
    shutdown: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl HookServer {
    /// Binds 127.0.0.1 on a free port and starts serving on a thread of its own.
    pub fn start(
        on_message: impl Fn(HookMessage) + Send + Sync + 'static,
    ) -> std::io::Result<HookServer> {
        let listener = StdListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_io()
            .enable_time()
            .build()?;
        let token = new_token();
        let context = Arc::new(Context {
            on_message: Arc::new(on_message),
            host: format!("127.0.0.1:{port}"),
            token: token.clone(),
        });
        let (shutdown, stopped) = oneshot::channel();
        let thread = thread::Builder::new()
            .name("den-hooks".into())
            .spawn(move || {
                runtime.block_on(async move {
                    if let Ok(listener) = TcpListener::from_std(listener) {
                        tokio::spawn(accept_loop(listener, context));
                        let _ = stopped.await;
                    }
                });
            })?;
        Ok(HookServer {
            port,
            token,
            shutdown: Some(shutdown),
            thread: Some(thread),
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// The secret every request must carry in the header `X-Den-Token`.
    pub fn token(&self) -> &str {
        &self.token
    }

    /// `http://127.0.0.1:<port>/hook/<event>?terminal=<id>`
    pub fn url(&self, terminal: TerminalId, event: &str) -> String {
        format!(
            "http://127.0.0.1:{}/hook/{event}?terminal={terminal}",
            self.port
        )
    }
}

impl Drop for HookServer {
    fn drop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn new_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

async fn accept_loop(listener: TcpListener, context: Arc<Context>) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        let context = Arc::clone(&context);
        tokio::spawn(async move {
            let service = service_fn(move |request| {
                let context = Arc::clone(&context);
                async move { Ok::<_, Infallible>(handle(&context, request).await) }
            });
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(IDLE_TIMEOUT)
                .serve_connection(TokioIo::new(stream), service)
                .await;
        });
    }
}

fn reply(status: StatusCode) -> Response<Empty<Bytes>> {
    let mut response = Response::new(Empty::new());
    *response.status_mut() = status;
    response
}

async fn handle(context: &Context, request: Request<Incoming>) -> Response<Empty<Bytes>> {
    match check(context, &request) {
        Ok((terminal, event)) => match read_json(request).await {
            Ok(body) => {
                (context.on_message)(HookMessage {
                    terminal,
                    event,
                    body,
                });
                reply(StatusCode::OK)
            }
            Err(status) => reply(status),
        },
        Err(status) => reply(status),
    }
}

fn check(
    context: &Context,
    request: &Request<Incoming>,
) -> Result<(TerminalId, String), StatusCode> {
    if request.method() != Method::POST {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let event = event_from_path(request.uri().path()).ok_or(StatusCode::NOT_FOUND)?;
    let terminal = terminal_from_query(request.uri().query()).ok_or(StatusCode::BAD_REQUEST)?;
    let headers = request.headers();
    if headers.get(HOST).map(|v| v.as_bytes()) != Some(context.host.as_bytes()) {
        return Err(StatusCode::FORBIDDEN);
    }
    if headers.contains_key(ORIGIN) {
        return Err(StatusCode::FORBIDDEN);
    }
    let token_ok = headers
        .get(TOKEN_HEADER)
        .is_some_and(|v| same_bytes(v.as_bytes(), context.token.as_bytes()));
    if !token_ok {
        return Err(StatusCode::FORBIDDEN);
    }
    let declared = headers
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > MAX_BODY_BYTES as u64) {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    Ok((terminal, event.to_owned()))
}

async fn read_json(request: Request<Incoming>) -> Result<serde_json::Value, StatusCode> {
    let body = Limited::new(request.into_body(), MAX_BODY_BYTES)
        .collect()
        .await
        .map_err(|error| {
            if error.downcast_ref::<LengthLimitError>().is_some() {
                StatusCode::PAYLOAD_TOO_LARGE
            } else {
                StatusCode::BAD_REQUEST
            }
        })?
        .to_bytes();
    serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_REQUEST)
}

fn event_from_path(path: &str) -> Option<&str> {
    let event = path.strip_prefix("/hook/")?;
    let valid = (1..=MAX_EVENT_LEN).contains(&event.len())
        && event.bytes().all(|b| b.is_ascii_alphabetic());
    valid.then_some(event)
}

fn terminal_from_query(query: Option<&str>) -> Option<TerminalId> {
    let value = query?
        .split('&')
        .find_map(|pair| pair.strip_prefix("terminal="))?;
    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::output::lock;
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use std::sync::Mutex;

    type Seen = Arc<Mutex<Vec<HookMessage>>>;

    fn server() -> (HookServer, Seen) {
        let seen: Seen = Arc::default();
        let sink = Arc::clone(&seen);
        let server = HookServer::start(move |m| lock(&sink).push(m)).unwrap();
        (server, seen)
    }

    fn connect(port: u16) -> TcpStream {
        let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(4)))
            .unwrap();
        stream
    }

    struct Req<'a> {
        method: &'a str,
        target: String,
        host: Option<String>,
        token: Option<String>,
        origin: bool,
        body: Vec<u8>,
        content_length: Option<usize>,
    }

    impl<'a> Req<'a> {
        fn valid(server: &HookServer, body: &str) -> Req<'a> {
            Req {
                method: "POST",
                target: "/hook/PreToolUse?terminal=7".into(),
                host: Some(format!("127.0.0.1:{}", server.port())),
                token: Some(server.token().to_owned()),
                origin: false,
                body: body.as_bytes().to_vec(),
                content_length: None,
            }
        }

        fn bytes(&self) -> Vec<u8> {
            let mut head = format!("{} {} HTTP/1.1\r\n", self.method, self.target);
            if let Some(host) = &self.host {
                head += &format!("Host: {host}\r\n");
            }
            if let Some(token) = &self.token {
                head += &format!("X-Den-Token: {token}\r\n");
            }
            if self.origin {
                head += "Origin: http://evil.example\r\n";
            }
            let length = self.content_length.unwrap_or(self.body.len());
            head += &format!("Content-Type: application/json\r\nContent-Length: {length}\r\n\r\n");
            let mut out = head.into_bytes();
            out.extend_from_slice(&self.body);
            out
        }
    }

    fn read_response(stream: &mut TcpStream) -> (u16, Vec<u8>) {
        let mut data = Vec::new();
        let mut chunk = [0u8; 1024];
        let split = loop {
            if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                break at + 4;
            }
            let n = stream.read(&mut chunk).expect("response head");
            assert!(n > 0, "closed before a full response head");
            data.extend_from_slice(&chunk[..n]);
        };
        let head = String::from_utf8_lossy(&data[..split]).to_ascii_lowercase();
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        let length: usize = head
            .lines()
            .find_map(|l| l.strip_prefix("content-length: "))
            .map_or(0, |v| v.trim().parse().unwrap());
        while data.len() < split + length {
            let n = stream.read(&mut chunk).expect("response body");
            assert!(n > 0, "closed before a full response body");
            data.extend_from_slice(&chunk[..n]);
        }
        (status, data[split..].to_vec())
    }

    fn send(server: &HookServer, req: &Req) -> u16 {
        let mut stream = connect(server.port());
        stream.write_all(&req.bytes()).unwrap();
        let (status, body) = read_response(&mut stream);
        assert!(body.is_empty());
        status
    }

    fn refused(edit: impl FnOnce(&mut Req), expected: u16) {
        let (server, seen) = server();
        let mut req = Req::valid(&server, "{}");
        edit(&mut req);
        assert_eq!(send(&server, &req), expected);
        assert!(lock(&seen).is_empty());
    }

    #[test]
    fn valid_post_is_delivered() {
        let (server, seen) = server();
        let req = Req::valid(&server, r#"{"tool_name":"Bash"}"#);
        assert_eq!(send(&server, &req), 200);
        let seen = lock(&seen);
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].terminal, 7);
        assert_eq!(seen[0].event, "PreToolUse");
        assert_eq!(seen[0].body["tool_name"], "Bash");
    }

    #[test]
    fn url_matches_the_rules() {
        let (server, seen) = server();
        let url = server.url(42, "Stop");
        assert_eq!(
            url,
            format!("http://127.0.0.1:{}/hook/Stop?terminal=42", server.port())
        );
        let mut req = Req::valid(&server, "{}");
        req.target = url
            .split(&format!("127.0.0.1:{}", server.port()))
            .nth(1)
            .unwrap()
            .into();
        assert_eq!(send(&server, &req), 200);
        assert_eq!(lock(&seen)[0].terminal, 42);
        assert_eq!(server.token().len(), 64);
        assert!(server.token().bytes().all(|b| b.is_ascii_hexdigit()));
    }

    #[test]
    fn other_query_keys_are_ignored() {
        let (server, seen) = server();
        let mut req = Req::valid(&server, "{}");
        req.target = "/hook/Stop?x=1&terminal=9&y=2".into();
        assert_eq!(send(&server, &req), 200);
        assert_eq!(lock(&seen)[0].terminal, 9);
    }

    #[test]
    fn wrong_token_is_forbidden() {
        refused(|r| r.token = Some("0".repeat(64)), 403);
        refused(|r| r.token = Some("short".into()), 403);
    }

    #[test]
    fn missing_token_is_forbidden() {
        refused(|r| r.token = None, 403);
    }

    #[test]
    fn origin_is_forbidden() {
        refused(|r| r.origin = true, 403);
    }

    #[test]
    fn wrong_host_is_forbidden() {
        let (server, seen) = server();
        let mut req = Req::valid(&server, "{}");
        req.host = Some(format!("localhost:{}", server.port()));
        assert_eq!(send(&server, &req), 403);
        assert!(lock(&seen).is_empty());
    }

    #[test]
    fn get_is_not_allowed() {
        refused(|r| r.method = "GET", 405);
    }

    #[test]
    fn bad_paths_are_not_found() {
        for path in [
            "/",
            "/hook",
            "/hook/",
            "/hook/Pre-Tool",
            "/hook/Pre1",
            "/hook/Stop/extra",
            "/other/Stop",
            &format!("/hook/{}", "a".repeat(65)),
        ] {
            refused(|r| r.target = format!("{path}?terminal=1"), 404);
        }
    }

    #[test]
    fn longest_event_name_is_accepted() {
        let (server, seen) = server();
        let mut req = Req::valid(&server, "{}");
        req.target = format!("/hook/{}?terminal=1", "a".repeat(64));
        assert_eq!(send(&server, &req), 200);
        assert_eq!(lock(&seen)[0].event.len(), 64);
    }

    #[test]
    fn missing_or_bad_terminal_is_a_bad_request() {
        for query in [
            "",
            "?other=1",
            "?terminal=",
            "?terminal=abc",
            "?terminal=-1",
            "?terminal=+1",
            "?terminal=4294967296",
        ] {
            refused(|r| r.target = format!("/hook/Stop{query}"), 400);
        }
    }

    #[test]
    fn bad_json_is_a_bad_request() {
        let (server, seen) = server();
        let req = Req::valid(&server, "{not json");
        assert_eq!(send(&server, &req), 400);
        assert!(lock(&seen).is_empty());
    }

    #[test]
    fn declared_oversize_body_is_too_large() {
        let (server, seen) = server();
        let mut req = Req::valid(&server, "{}");
        req.content_length = Some(MAX_BODY_BYTES + 1);
        assert_eq!(send(&server, &req), 413);
        assert!(lock(&seen).is_empty());
    }

    #[test]
    fn sent_oversize_body_is_too_large() {
        let (server, seen) = server();
        let mut stream = connect(server.port());
        let head = format!(
            "POST /hook/Stop?terminal=1 HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-Den-Token: {}\r\nTransfer-Encoding: chunked\r\n\r\n",
            server.port(),
            server.token()
        );
        let mut request = head.into_bytes();
        request.extend_from_slice(format!("{:x}\r\n", MAX_BODY_BYTES + 1).as_bytes());
        request.resize(request.len() + MAX_BODY_BYTES + 1, b'x');
        request.extend_from_slice(b"\r\n0\r\n\r\n");
        let _ = stream.write_all(&request);
        let (status, _) = read_response(&mut stream);
        assert_eq!(status, 413);
        assert!(lock(&seen).is_empty());
    }

    #[test]
    fn body_at_the_limit_is_accepted() {
        let (server, seen) = server();
        let mut body = br#"{"a":""#.to_vec();
        body.resize(MAX_BODY_BYTES - 2, b'x');
        body.extend_from_slice(br#""}"#);
        assert_eq!(body.len(), MAX_BODY_BYTES);
        let mut req = Req::valid(&server, "");
        req.body = body;
        assert_eq!(send(&server, &req), 200);
        assert_eq!(lock(&seen).len(), 1);
    }

    #[test]
    fn two_requests_share_one_connection() {
        let (server, seen) = server();
        let mut stream = connect(server.port());
        for n in 1..=2 {
            let mut req = Req::valid(&server, &format!(r#"{{"n":{n}}}"#));
            req.target = format!("/hook/Stop?terminal={n}");
            stream.write_all(&req.bytes()).unwrap();
            let (status, body) = read_response(&mut stream);
            assert_eq!(status, 200);
            assert!(body.is_empty());
        }
        let seen = lock(&seen);
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[1].terminal, 2);
        assert_eq!(seen[1].body["n"], 2);
    }

    #[test]
    fn dropping_the_server_closes_the_port() {
        let (server, _seen) = server();
        let port = server.port();
        let mut open = connect(port);
        let started = std::time::Instant::now();
        drop(server);
        assert!(started.elapsed() < Duration::from_secs(2));
        let mut byte = [0u8; 1];
        assert!(matches!(open.read(&mut byte), Ok(0) | Err(_)));
        match TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_secs(1),
        ) {
            Err(_) => {}
            Ok(mut stream) => {
                let _ = stream.write_all(b"POST /hook/Stop?terminal=1 HTTP/1.1\r\n\r\n");
                stream
                    .set_read_timeout(Some(Duration::from_secs(1)))
                    .unwrap();
                assert!(matches!(stream.read(&mut byte), Ok(0) | Err(_)));
            }
        }
    }

    #[test]
    fn tokens_differ_between_servers() {
        let (a, _) = server();
        let (b, _) = server();
        assert_ne!(a.token(), b.token());
        assert_ne!(a.port(), b.port());
    }
}
