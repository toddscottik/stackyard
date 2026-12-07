use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::time::Duration;

use stackyard_core::{roundtrip, roundtrip_within, Command as EngineCommand, Outcome};
use tokio::time::{sleep, Instant};

struct ForegroundEngine {
    child: Child,
    data: PathBuf,
}

impl Drop for ForegroundEngine {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
        let _ = fs::remove_dir_all(&self.data);
    }
}

#[tokio::test]
async fn cli_serve_starts_an_engine_in_the_foreground() {
    let data = stackyard_core::disposable_dir("cli-serve");
    let child = Command::new(env!("CARGO_BIN_EXE_stackyard"))
        .arg("serve")
        .arg("--data-dir")
        .arg(&data)
        .spawn()
        .expect("start foreground engine");
    let mut engine = ForegroundEngine { child, data };

    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(exit) = engine.child.try_wait().expect("check serve process") {
            panic!("serve exited before accepting requests: {exit}");
        }
        if let Ok(Outcome::Status { pid, .. }) = roundtrip_within(
            &engine.data,
            EngineCommand::Status,
            Duration::from_millis(250),
        )
        .await
        {
            assert_eq!(pid, engine.child.id());
            break;
        }
        assert!(Instant::now() < deadline, "serve did not accept requests");
        sleep(Duration::from_millis(30)).await;
    }

    assert_eq!(
        roundtrip(&engine.data, EngineCommand::Stop)
            .await
            .expect("stop foreground engine"),
        Outcome::Stopped
    );
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(exit) = engine.child.try_wait().expect("wait for serve process") {
            assert!(exit.success(), "serve exited with {exit}");
            break;
        }
        assert!(Instant::now() < deadline, "serve did not exit after stop");
        sleep(Duration::from_millis(30)).await;
    }
}
