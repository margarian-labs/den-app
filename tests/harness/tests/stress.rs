use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use harness::*;

const WIDE: Size = Size {
    cols: 200,
    rows: 50,
};
const NORMAL: Size = Size { cols: 80, rows: 24 };

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn secs_n(n: u64) -> Duration {
    Duration::from_secs(n)
}

fn contract(sink: &TestSink) -> Result<(), String> {
    let problems = sink.contract_problems();
    if problems.is_empty() {
        Ok(())
    } else {
        Err(format!("sink contract: {}", problems.join("; ")))
    }
}

#[test]
fn flood_is_bounded() {
    for_each_source("flood_is_bounded", |_, source| {
        let sink = TestSink::new();
        let start = Instant::now();
        let _pty = spawn(source, &["flood", "100"], WIDE, sink.clone())?;
        let exit = sink
            .wait_exit(secs_n(120))
            .step("flood 100 reports its exit within 120 s")?;
        let elapsed = start.elapsed();
        if exit.code != 0 {
            return Err(format!("exit code {}", exit.code));
        }
        let tail = sink.tail();
        if find(&tail, b"FLOOD-END").is_none() {
            return Err("FLOOD-END is not in the last 64 KiB".to_string());
        }
        contract(&sink)?;
        let total = sink.total();
        Ok(format!(
            "bytes={total} calls={} max_chunk={} time={} MB/s={:.1} end_lines={:?}",
            sink.calls(),
            sink.max_chunk(),
            secs(elapsed),
            total as f64 / 1e6 / elapsed.as_secs_f64(),
            number_after(&tail, b"FLOOD-END ")
        ))
    });
}

#[test]
fn kill_in_mid_flood() {
    for_each_source("kill_in_mid_flood", |_, source| {
        let sink = TestSink::new();
        let pty = spawn(source, &["flood-forever"], WIDE, sink.clone())?;
        let pid = pty.pid();
        sink.wait_until(secs_n(10), |s| s.total > 0)
            .then_some(())
            .step("first output arrives")?;
        thread::sleep(ms(500));
        let killed_at = Instant::now();
        pty.kill().step("kill")?;
        let kill_time = killed_at.elapsed();
        if kill_time >= secs_n(1) {
            return Err(format!("kill took {}", secs(kill_time)));
        }
        let exit = sink
            .wait_exit(secs_n(5))
            .step("exit reported within 5 s of kill")?;
        let exit_time = killed_at.elapsed();
        let gone = wait_pid_gone(pid, secs_n(5))?;
        Ok(format!(
            "kill={} exit_after={} code={} pid_gone_after={}",
            secs(kill_time),
            secs(exit_time),
            exit.code,
            secs(gone)
        ))
    });
}

#[test]
fn resize_storm() {
    for_each_source("resize_storm", |_, source| {
        let sink = TestSink::new();
        let pty = spawn(source, &["size", "30"], NORMAL, sink.clone())?;
        sink.wait_until(secs_n(10), |s| last_size(&s.tail).is_some())
            .then_some(())
            .step("first SIZE line arrives")?;
        let mut rng = Lcg::new(0x5eed);
        let mut last = NORMAL;
        let start = Instant::now();
        for i in 0..500 {
            last = Size {
                cols: rng.between(20, 300) as u16,
                rows: rng.between(5, 100) as u16,
            };
            pty.resize(last)
                .step(&format!("resize #{i} to {}x{}", last.cols, last.rows))?;
            thread::sleep(ms(10));
        }
        let storm = start.elapsed();
        let want = (last.cols, last.rows);
        if !sink.wait_until(secs_n(30), |s| last_size(&s.tail) == Some(want)) {
            return Err(format!(
                "last SIZE is {:?}, expected {want:?} within 30 s",
                last_size(&sink.tail())
            ));
        }
        if sink.exit().is_some() {
            return Err("program exited during the storm".to_string());
        }
        Ok(format!(
            "storm={} final={}x{} total_to_settle={}",
            secs(storm),
            last.cols,
            last.rows,
            secs(start.elapsed())
        ))
    });
}

#[test]
fn orphans() {
    for_each_source("orphans", |_, source| {
        let sink = TestSink::new();
        let pty = spawn(source, &["spawn-hang"], NORMAL, sink.clone())?;
        let program = pty.pid();
        sink.wait_until(secs_n(10), |s| {
            number_after(&s.tail, b"CHILD ").is_some() && number_after(&s.tail, b"SELF ").is_some()
        })
        .then_some(())
        .step("CHILD and SELF are printed")?;
        let tail = sink.tail();
        let child = number_after(&tail, b"CHILD ").step("parse CHILD")?;
        let own = number_after(&tail, b"SELF ").step("parse SELF")?;
        end_program(pty);
        let child_gone = wait_pid_gone(child, secs_n(5))?;
        let own_gone = wait_pid_gone(own, secs_n(5))?;
        let program_gone = wait_pid_gone(program, secs_n(5))?;
        Ok(format!(
            "child={child} self={own} program={program} gone_after child={} self={} program={}",
            secs(child_gone),
            secs(own_gone),
            secs(program_gone)
        ))
    });
}

#[test]
fn drop_while_blocked() {
    for_each_source("drop_while_blocked", |_, source| {
        let sink = TestSink::new().blocking_after(0);
        let pty = spawn(source, &["flood", "5"], WIDE, sink.clone())?;
        if !sink.wait_blocked(secs_n(10)) {
            sink.release();
            return Err("the sink never received a first chunk".to_string());
        }
        let (tx, rx) = mpsc::channel();
        let start = Instant::now();
        let dropper = thread::spawn(move || {
            end_program(pty);
            let _ = tx.send(());
        });
        let returned = rx.recv_timeout(secs_n(5)).is_ok();
        let took = start.elapsed();
        sink.release();
        if returned {
            let _ = dropper.join();
        }
        if !returned {
            return Err("drop did not return within 5 s while the sink was blocked".to_string());
        }
        if took >= secs_n(1) {
            return Err(format!("drop took {}", secs(took)));
        }
        Ok(format!("drop={}", secs(took)))
    });
}

#[test]
fn hidden_does_not_stall() {
    for_each_source("hidden_does_not_stall", |_, source| {
        let sink = TestSink::new().discarding();
        let start = Instant::now();
        let _pty = spawn(source, &["flood", "20"], WIDE, sink.clone())?;
        let exit = sink
            .wait_exit(secs_n(60))
            .step("flood 20 reports its exit within 60 s")?;
        let elapsed = start.elapsed();
        if exit.code != 0 {
            return Err(format!("exit code {}", exit.code));
        }
        contract(&sink)?;
        let total = sink.total();
        Ok(format!(
            "bytes={total} time={} MB/s={:.1}",
            secs(elapsed),
            total as f64 / 1e6 / elapsed.as_secs_f64()
        ))
    });
}

#[test]
fn backpressure() {
    for_each_source("backpressure", |_, source| {
        let sink = TestSink::new().blocking_after(256 * 1024);
        let _pty = spawn(source, &["flood", "5"], WIDE, sink.clone())?;
        if !sink.wait_blocked(secs_n(10)) {
            sink.release();
            return Err("the sink never reached 256 KiB".to_string());
        }
        let held = sink.total();
        for slice in 0..6 {
            thread::sleep(ms(500));
            if sink.total() != held {
                sink.release();
                return Err(format!(
                    "output grew from {held} to {} while the sink was blocked (after {} ms)",
                    sink.total(),
                    (slice + 1) * 500
                ));
            }
        }
        if sink.exit().is_some() {
            sink.release();
            return Err("exit reported while the sink was blocked".to_string());
        }
        sink.release();
        let ended = sink.wait_for(b"FLOOD-END", secs_n(60));
        let exit = sink.wait_exit(secs_n(10));
        if !ended {
            return Err("FLOOD-END did not arrive within 60 s of the release".to_string());
        }
        let exit = exit.step("exit reported after the release")?;
        if exit.code != 0 {
            return Err(format!("exit code {}", exit.code));
        }
        contract(&sink)?;
        Ok(format!("held_at={held} final_bytes={}", sink.total()))
    });
}
