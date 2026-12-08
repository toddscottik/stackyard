use stackyard_core::{Error, Result, Store};

use crate::{supervisor::Supervisor, tasks::TaskBoard};

/// Dispatch serializes new commands. Background tasks must keep their active
/// markers until their final write, including after a cancellation request.
pub fn require_idle(
    store: &Store,
    tasks: &TaskBoard,
    supervisor: &Supervisor,
    project_id: &str,
) -> Result<()> {
    if tasks.project_is_busy(project_id) || supervisor.project_is_busy(project_id) {
        return Err(Error::ProjectBusy {
            id: project_id.to_owned(),
            state: "project operations are still active. Stop its services and wait for Activity to finish".into(),
        });
    }
    store.require_stopped_project(project_id).map(|_| ())
}

pub fn forget_project(
    store: &Store,
    tasks: &TaskBoard,
    supervisor: &Supervisor,
    project_id: &str,
) -> Result<()> {
    require_idle(store, tasks, supervisor, project_id)?;
    store.forget_project(project_id)?;
    supervisor.clear_stop_flags(project_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use stackyard_core::{disposable_dir, prepare_data_dir, ProjectRecord};

    use super::*;
    use crate::supervisor;

    #[test]
    fn forget_waits_for_active_task_to_finish_after_cancellation() {
        let data = prepare_data_dir(&disposable_dir("forget-task")).unwrap();
        let store = Store::open(&data).unwrap();
        let tasks = TaskBoard::new();
        let supervisor = supervisor::new(data.clone());
        let project_id = "fixture";
        store
            .insert_project(&ProjectRecord {
                id: project_id.into(),
                name: project_id.into(),
                root: data.join("project").display().to_string(),
            })
            .unwrap();

        let (id, _) = tasks.start("fixture task".into(), project_id, "dependency", None);
        let assert_busy = || {
            assert!(matches!(
                forget_project(&store, &tasks, &supervisor, project_id),
                Err(Error::ProjectBusy { id, .. }) if id == project_id
            ));
            assert!(store.get_project(project_id).unwrap().is_some());
        };
        assert_busy();
        assert!(tasks.cancel(&id));
        assert_busy();
        tasks.finish(&id, "cancelled", "cancelled");

        forget_project(&store, &tasks, &supervisor, project_id).unwrap();
        assert!(store.get_project(project_id).unwrap().is_none());
        drop(store);
        std::fs::remove_dir_all(data).unwrap();
    }
}
