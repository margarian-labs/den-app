//! The bounded buffer between one program and the view that draws it.

use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use crate::api::{Event, TerminalId};

/// Bytes kept for a view that comes later (a rebuilt web view, a hidden session shown again).
pub const REPLAY_BYTES: usize = 2 * 1024 * 1024;
/// Bytes a view may be behind before the program is paused.
pub const WINDOW_BYTES: u64 = 1024 * 1024;

const CUT_SEARCH_BYTES: usize = 4096;
const MIN_RING_CAPACITY: usize = 4096;

/// Where the output of one program goes. Called under the hub's lock, so it must return quickly.
pub trait View: Send + 'static {
    /// `false` means the view is gone; the hub forgets it.
    fn bytes(&mut self, chunk: &[u8]) -> bool;
}

/// What the hub needs to tell the rest of the core.
pub type EventSink = Box<dyn Fn(Event) + Send + Sync + 'static>;

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

struct State {
    ring: VecDeque<u8>,
    cut: bool,
    view: Option<Box<dyn View>>,
    unacked: u64,
    closed: bool,
}

impl State {
    fn append(&mut self, chunk: &[u8]) {
        let chunk = if chunk.len() > REPLAY_BYTES {
            self.ring.clear();
            self.cut = true;
            &chunk[chunk.len() - REPLAY_BYTES..]
        } else {
            chunk
        };
        let overflow = (self.ring.len() + chunk.len()).saturating_sub(REPLAY_BYTES);
        if overflow > 0 {
            self.ring.drain(..overflow);
            self.cut = true;
        }
        let need = self.ring.len() + chunk.len();
        if need > self.ring.capacity() {
            let target = need
                .max(self.ring.capacity() * 2)
                .clamp(MIN_RING_CAPACITY, REPLAY_BYTES);
            self.ring.reserve_exact(target - self.ring.len());
        }
        self.ring.extend(chunk);
    }

    fn replay(&mut self) -> &[u8] {
        let cut = self.cut;
        let all = self.ring.make_contiguous();
        if !cut {
            return all;
        }
        let head = &all[..all.len().min(CUT_SEARCH_BYTES)];
        match head.iter().position(|&b| b == b'\n') {
            Some(at) => &all[at + 1..],
            None => all,
        }
    }
}

struct Shared {
    id: TerminalId,
    events: EventSink,
    state: Mutex<State>,
    released: Condvar,
}

/// One program's output. Cheap to clone; all clones are the same hub.
#[derive(Clone)]
pub struct OutputHub {
    shared: Arc<Shared>,
}

impl OutputHub {
    pub fn new(id: TerminalId, events: EventSink) -> OutputHub {
        OutputHub {
            shared: Arc::new(Shared {
                id,
                events,
                state: Mutex::new(State {
                    ring: VecDeque::new(),
                    cut: false,
                    view: None,
                    unacked: 0,
                    closed: false,
                }),
                released: Condvar::new(),
            }),
        }
    }

    /// Called by the reader thread with the program's next bytes. With a view attached it blocks
    /// while the view is more than `WINDOW_BYTES` behind (the program is then paused) and goes on
    /// when the view is at most half of that behind, or is gone. With no view it never blocks: the
    /// bytes go into the replay buffer and the oldest are dropped.
    pub fn push(&self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let shared = &self.shared;
        let mut state = lock(&shared.state);
        state.append(bytes);
        let delivered = state.view.as_mut().map(|view| view.bytes(bytes));
        match delivered {
            Some(true) => state.unacked += bytes.len() as u64,
            Some(false) => state.view = None,
            None => {}
        }
        if state.closed || state.view.is_none() || state.unacked <= WINDOW_BYTES {
            return;
        }
        let behind = state.unacked;
        drop(state);

        // Events go out with the lock released. The wait re-reads the current view each time, so
        // a replacement view that is itself far behind keeps the pusher waiting without a new
        // Paused: one pause is one blocked stretch, always closed by exactly one Resumed.
        (shared.events)(Event::Paused {
            id: shared.id,
            behind,
        });
        let mut state = lock(&shared.state);
        while !state.closed && state.view.is_some() && state.unacked > WINDOW_BYTES / 2 {
            state = shared
                .released
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
        drop(state);
        (shared.events)(Event::Resumed { id: shared.id });
    }

    /// Replaces the view. The new view first gets the replay buffer in one call, then live bytes.
    /// A cut replay starts after the first line feed in its first 4,096 bytes, if there is one.
    pub fn attach(&self, view: impl View) {
        let mut view: Box<dyn View> = Box::new(view);
        let mut state = lock(&self.shared.state);
        let replay = state.replay();
        let replay_len = replay.len();
        let alive = replay.is_empty() || view.bytes(replay);
        if alive {
            state.unacked = replay_len as u64;
            state.view = Some(view);
        } else {
            state.view = None;
        }
        drop(state);
        self.shared.released.notify_all();
    }

    pub fn detach(&self) {
        lock(&self.shared.state).view = None;
        self.shared.released.notify_all();
    }

    /// The view has drawn this many bytes.
    pub fn ack(&self, bytes: u64) {
        let mut state = lock(&self.shared.state);
        state.unacked = state.unacked.saturating_sub(bytes);
        drop(state);
        self.shared.released.notify_all();
    }

    /// The program is gone; nothing blocks any more and the replay stays readable.
    pub fn close(&self) {
        lock(&self.shared.state).closed = true;
        self.shared.released.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::thread;
    use std::time::{Duration, Instant};

    type Events = Arc<Mutex<Vec<Event>>>;

    fn hub() -> (OutputHub, Events) {
        let events: Events = Arc::default();
        let sink = events.clone();
        let hub = OutputHub::new(7, Box::new(move |e| lock(&sink).push(e)));
        (hub, events)
    }

    #[derive(Clone, Default)]
    struct Rec {
        data: Arc<Mutex<Vec<u8>>>,
        calls: Arc<Mutex<Vec<usize>>>,
    }

    impl Rec {
        fn view(&self) -> RecView {
            RecView {
                rec: self.clone(),
                keep: true,
            }
        }
        fn data(&self) -> Vec<u8> {
            lock(&self.data).clone()
        }
        fn calls(&self) -> Vec<usize> {
            lock(&self.calls).clone()
        }
    }

    struct RecView {
        rec: Rec,
        keep: bool,
    }

    impl View for RecView {
        fn bytes(&mut self, chunk: &[u8]) -> bool {
            lock(&self.rec.data).extend_from_slice(chunk);
            lock(&self.rec.calls).push(chunk.len());
            self.keep
        }
    }

    fn wait_until(what: &str, cond: impl Fn() -> bool) {
        let start = Instant::now();
        while !cond() {
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "timed out: {what}"
            );
            thread::sleep(Duration::from_millis(1));
        }
    }

    fn paused(events: &Events) -> bool {
        lock(events)
            .iter()
            .any(|e| matches!(e, Event::Paused { .. }))
    }

    struct Blocked {
        done: Arc<AtomicBool>,
        handle: thread::JoinHandle<()>,
    }

    fn push_in_thread(hub: &OutputHub, bytes: Vec<u8>) -> Blocked {
        let done = Arc::new(AtomicBool::new(false));
        let flag = done.clone();
        let hub = hub.clone();
        let handle = thread::spawn(move || {
            hub.push(&bytes);
            flag.store(true, Ordering::SeqCst);
        });
        Blocked { done, handle }
    }

    impl Blocked {
        fn assert_still_blocked(&self) {
            thread::sleep(Duration::from_millis(100));
            assert!(!self.done.load(Ordering::SeqCst), "push returned early");
        }
        fn finish(self) {
            wait_until("push to return", || self.done.load(Ordering::SeqCst));
            self.handle.join().unwrap();
        }
    }

    fn fill_to_window(hub: &OutputHub) {
        hub.push(&vec![1; WINDOW_BYTES as usize]);
    }

    #[test]
    fn order_across_concurrent_attach() {
        const NUMBERS: u64 = 120_000;
        const PER_PUSH: u64 = 50;
        let (hub, _) = hub();
        let progress = Arc::new(AtomicUsize::new(0));
        let pusher = {
            let hub = hub.clone();
            let progress = progress.clone();
            thread::spawn(move || {
                for chunk in 0..NUMBERS / PER_PUSH {
                    let mut bytes = Vec::new();
                    for n in chunk * PER_PUSH..(chunk + 1) * PER_PUSH {
                        bytes.extend_from_slice(&n.to_le_bytes());
                    }
                    hub.push(&bytes);
                    progress.store(chunk as usize + 1, Ordering::SeqCst);
                    thread::yield_now();
                }
            })
        };
        let mut recs = Vec::new();
        for i in 0..20 {
            while progress.load(Ordering::SeqCst) < i * 100 {
                thread::yield_now();
            }
            let rec = Rec::default();
            hub.attach(rec.view());
            recs.push(rec);
        }
        pusher.join().unwrap();
        for (i, rec) in recs.iter().enumerate() {
            let data = rec.data();
            assert_eq!(data.len() % 8, 0);
            for (n, word) in data.chunks(8).enumerate() {
                assert_eq!(u64::from_le_bytes(word.try_into().unwrap()), n as u64);
            }
            if i == recs.len() - 1 {
                assert_eq!(data.len() as u64, NUMBERS * 8);
            }
        }
    }

    #[test]
    fn pause_and_resume_at_exact_thresholds() {
        let (hub, events) = hub();
        hub.attach(Rec::default().view());
        fill_to_window(&hub);
        assert!(lock(&events).is_empty());
        let blocked = push_in_thread(&hub, vec![2]);
        wait_until("Paused", || paused(&events));
        hub.ack(WINDOW_BYTES / 2);
        blocked.assert_still_blocked();
        hub.ack(1);
        blocked.finish();
        assert_eq!(
            *lock(&events),
            vec![
                Event::Paused {
                    id: 7,
                    behind: WINDOW_BYTES + 1
                },
                Event::Resumed { id: 7 }
            ]
        );
    }

    #[test]
    fn ack_saturates() {
        let (hub, events) = hub();
        hub.attach(Rec::default().view());
        hub.ack(u64::MAX);
        fill_to_window(&hub);
        assert!(lock(&events).is_empty());
    }

    #[test]
    fn detach_releases_waiter() {
        let (hub, events) = hub();
        hub.attach(Rec::default().view());
        fill_to_window(&hub);
        let blocked = push_in_thread(&hub, vec![2]);
        wait_until("Paused", || paused(&events));
        hub.detach();
        blocked.finish();
        assert_eq!(lock(&events).len(), 2);
        assert_eq!(lock(&events)[1], Event::Resumed { id: 7 });
    }

    #[test]
    fn close_releases_waiter_and_later_pushes_never_block() {
        let (hub, events) = hub();
        let rec = Rec::default();
        hub.attach(rec.view());
        fill_to_window(&hub);
        let blocked = push_in_thread(&hub, vec![2]);
        wait_until("Paused", || paused(&events));
        hub.close();
        blocked.finish();
        hub.push(&vec![3; 2 * WINDOW_BYTES as usize]);
        assert_eq!(lock(&events).len(), 2);
        assert_eq!(rec.data().len(), 3 * WINDOW_BYTES as usize + 1);
    }

    #[test]
    fn replacement_wakes_waiter_which_waits_on_the_new_view() {
        let (hub, events) = hub();
        hub.attach(Rec::default().view());
        fill_to_window(&hub);
        let blocked = push_in_thread(&hub, vec![2]);
        wait_until("Paused", || paused(&events));
        let second = Rec::default();
        hub.attach(second.view());
        assert_eq!(second.calls(), vec![WINDOW_BYTES as usize + 1]);
        blocked.assert_still_blocked();
        hub.ack(WINDOW_BYTES / 2 + 1);
        blocked.finish();
        assert_eq!(lock(&events).len(), 2);
    }

    #[test]
    fn replacement_by_a_view_that_is_gone_releases_waiter() {
        let (hub, events) = hub();
        hub.attach(Rec::default().view());
        fill_to_window(&hub);
        let blocked = push_in_thread(&hub, vec![2]);
        wait_until("Paused", || paused(&events));
        hub.attach(RecView {
            rec: Rec::default(),
            keep: false,
        });
        blocked.finish();
    }

    #[test]
    fn ring_drops_oldest_and_cuts_after_line_feed() {
        let dropped = 5;
        let total = REPLAY_BYTES + dropped;
        let stream_with_lf = |at: usize| {
            let mut stream = vec![b'a'; total];
            stream[at] = b'\n';
            stream
        };
        let replay_of = |stream: &[u8]| {
            let (hub, _) = hub();
            hub.push(stream);
            let rec = Rec::default();
            hub.attach(rec.view());
            assert_eq!(rec.calls().len(), 1);
            rec.data()
        };

        let stream = stream_with_lf(dropped + 100);
        assert_eq!(replay_of(&stream), stream[dropped + 101..]);

        let stream = stream_with_lf(dropped + 4095);
        assert_eq!(replay_of(&stream), stream[dropped + 4096..]);

        let stream = stream_with_lf(dropped + 4096);
        assert_eq!(replay_of(&stream), stream[dropped..]);

        let stream = vec![b'a'; total];
        assert_eq!(replay_of(&stream), stream[dropped..]);
    }

    #[test]
    fn ring_keeps_the_newest_bytes_across_pushes() {
        let (hub, _) = hub();
        let mut all = Vec::new();
        for i in 0..40u8 {
            let chunk = vec![i; 100_000];
            hub.push(&chunk);
            all.extend_from_slice(&chunk);
        }
        let rec = Rec::default();
        hub.attach(rec.view());
        assert_eq!(rec.data(), all[all.len() - REPLAY_BYTES..]);
    }

    #[test]
    fn uncut_replay_is_whole_and_empty_replay_makes_no_call() {
        let (hub, _) = hub();
        let empty = Rec::default();
        hub.attach(empty.view());
        assert!(empty.calls().is_empty());
        hub.push(b"x\nyz");
        let rec = Rec::default();
        hub.attach(rec.view());
        assert_eq!(rec.calls(), vec![4]);
        assert_eq!(rec.data(), b"x\nyz");
    }

    #[test]
    fn replay_after_close() {
        let (hub, _) = hub();
        hub.push(b"hello");
        hub.close();
        let rec = Rec::default();
        hub.attach(rec.view());
        assert_eq!(rec.data(), b"hello");
        hub.push(b" more");
        assert_eq!(rec.data(), b"hello more");
    }

    #[test]
    fn view_returning_false_is_dropped_without_blocking() {
        let (hub, events) = hub();
        let rec = Rec::default();
        hub.attach(RecView {
            rec: rec.clone(),
            keep: false,
        });
        hub.push(&vec![1; 2 * WINDOW_BYTES as usize]);
        hub.push(b"more");
        assert_eq!(rec.calls(), vec![2 * WINDOW_BYTES as usize]);
        assert!(lock(&events).is_empty());
    }

    #[test]
    fn no_view_never_blocks_and_memory_is_capped() {
        let (hub, events) = hub();
        let start = Instant::now();
        let chunk = vec![9u8; 64 * 1024];
        for _ in 0..160 {
            hub.push(&chunk);
        }
        assert!(start.elapsed() < Duration::from_secs(2));
        assert!(lock(&events).is_empty());
        let state = lock(&hub.shared.state);
        assert_eq!(state.ring.len(), REPLAY_BYTES);
        assert!(state.ring.capacity() <= REPLAY_BYTES + 64 * 1024);
    }

    #[test]
    fn memory_stays_capped_for_odd_chunk_sizes() {
        let (hub, _) = hub();
        let sizes = [
            1usize,
            7,
            4095,
            65_536,
            300_001,
            REPLAY_BYTES,
            REPLAY_BYTES + 1,
            3,
        ];
        for round in 0..3 {
            for size in sizes {
                hub.push(&vec![round as u8; size]);
                let state = lock(&hub.shared.state);
                assert!(state.ring.len() <= REPLAY_BYTES);
                assert!(state.ring.capacity() <= REPLAY_BYTES + 64 * 1024);
            }
        }
    }
}
