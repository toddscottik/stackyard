
import { useEffect, useRef, useState } from "react";
import { api, errorText, type CreatePlan, type Project } from "./api";
import type { ActivityController } from "./panels/Activity";
import { recalled, remember } from "./preferences";

export type CreationAttempt = { key: string; plan: CreatePlan; kind: "generate" | "install"; id: string };
export type CreationResult = {
  pending?: boolean;
  canRetry?: boolean;
  error?: string;
  project?: Project;
};

export function expectedProject(attempt: CreationAttempt) {
  return attempt.plan.project_id ?? attempt.plan.request.name;
}

function readAttempts(dataDir: string): CreationAttempt[] {
  try {
    const saved = recalled(`create-attempts-v2.${dataDir}`);
    const value: unknown = JSON.parse(saved ?? "null");
    if (Array.isArray(value)) return value.filter(validAttempt);
    const legacy: unknown = JSON.parse(recalled(`create-attempt-v1.${dataDir}`) ?? "null");
    if (validAttempt(legacy)) return [{ ...legacy, key: "legacy" }];
  } catch {
    // Invalid preferences cannot resume an operation.
  }
  return [];
}

function validAttempt(value: unknown): value is CreationAttempt {
  if (!value || typeof value !== "object") return false;
  const attempt = value as CreationAttempt;
  return typeof attempt.plan?.request?.name === "string" && typeof attempt.plan.target === "string"
    && typeof attempt.plan.fingerprint === "string" && typeof attempt.id === "string"
    && (attempt.kind === "generate" || attempt.kind === "install");
}

export function useCreation(dataDir: string | undefined, activity: ActivityController,
  onProject: (attempt: CreationAttempt, project: Project) => void) {
  const [stored, setStored] = useState<{ profile: string; attempts: CreationAttempt[] }>();
  const savedAttempts = useRef(stored);
  const [results, setResults] = useState<Record<string, CreationResult>>({});
  const active = useRef(new Set<string>());
  const checked = useRef(new Map<string, string>());
  const currentProfile = useRef(dataDir);
  currentProfile.current = dataDir;
  const attempts = stored?.profile === dataDir ? stored?.attempts ?? [] : [];

  useEffect(() => {
    checked.current.clear();
    setResults({});
    if (!dataDir) return;
    const attempts = readAttempts(dataDir);
    savedAttempts.current = { profile: dataDir, attempts };
    setStored(savedAttempts.current);
    remember(`create-attempts-v2.${dataDir}`, JSON.stringify(attempts));
  }, [dataDir]);

  function update(key: string, value: CreationAttempt | null) {
    if (!dataDir || currentProfile.current !== dataDir) return;
    const previous = savedAttempts.current;
    if (previous?.profile !== dataDir) return;
    const attempts = previous.attempts.filter((attempt) => attempt.key !== key);
    if (value) attempts.push(value);
    savedAttempts.current = { profile: dataDir, attempts };
    remember(`create-attempts-v2.${dataDir}`, JSON.stringify(attempts));
    setStored(savedAttempts.current);
  }

  async function submit(plan: CreatePlan, key: string) {
    const token = `${dataDir}:${key}`;
    if (!activity.ready || !dataDir || savedAttempts.current?.profile !== dataDir || active.current.has(token)) return;
    active.current.add(token);
    const attempt: CreationAttempt = { key, kind: "generate", id: "", plan };
    update(key, attempt);
    setResults((previous) => ({ ...previous, [key]: { pending: true } }));
    try {
      const task = await activity.startCreate(plan);
      update(key, { ...attempt, id: task.id });
    } catch (error) {
      if (currentProfile.current === dataDir) {
        setResults((previous) => ({ ...previous, [key]: { error: errorText(error) } }));
      }
    } finally {
      active.current.delete(token);
      checked.current.delete(token);
      if (currentProfile.current === dataDir) {
        setResults((previous) => ({ ...previous, [key]: { ...previous[key], pending: false } }));
      }
    }
  }

  useEffect(() => {
    if (!activity.ready) {
      checked.current.clear();
      return;
    }
    for (const attempt of attempts) {
      const { key, kind, id } = attempt;
      const token = `${dataDir}:${key}`;
      const projectId = expectedProject(attempt);
      const scopeLabel = `deps install ${projectId}`;
      const entry = activity.entries.find((item) => id ? item.id === id
        : item.state === "running" && (kind === "generate"
          ? item.taskKind && item.projectId ? item.taskKind === "create" && item.projectId === projectId
            : item.label === `create project ${attempt.plan.request.name}`
          : item.label === scopeLabel || item.label.startsWith(scopeLabel + "/")));
      if (entry?.state === "running" && !id) {
        update(key, { ...attempt, id: entry.id });
        continue;
      }
      if (entry?.state === "running" && kind === "generate") continue;
      const signature = `${id}:${entry?.state ?? ""}`;
      if (active.current.has(token) || checked.current.get(token) === signature) continue;
      checked.current.set(token, signature);

      async function reconcile() {
        active.current.add(token);
        let result: CreationResult;
        try {
          if (id && !entry) {
            try {
              const task = await activity.recoverTask(id);
              if (task.state === "running" && kind === "generate") return;
            } catch (error) {
              if (!errorText(error).includes(`task ${id} was not found`)) throw error;
            }
          }
          const project = await api.project(projectId);
          if (project.root !== attempt.plan.target) {
            result = { error: "This project is registered in a different folder." };
          } else {
            result = { project };
          }
        } catch (error) {
          const missing = errorText(error).includes(`project ${projectId} was not found`);
          result = missing && kind === "generate"
            ? { canRetry: true, error: entry?.message || "No project is registered for this plan. Retrying checks the destination again." }
            : { error: errorText(error) };
        } finally {
          active.current.delete(token);
        }
        if (currentProfile.current !== dataDir) return;
        setResults((previous) => ({ ...previous, [key]: result }));
        if (result.project) {
          onProject(attempt, result.project);
          if (kind === "generate") update(key, null);
        }
      }

      void reconcile();
    }
  }, [activity.ready, activity.entries, attempts, dataDir, results]);

  function check(key: string) {
    checked.current.delete(`${dataDir}:${key}`);
    setResults((previous) => ({ ...previous, [key]: {} }));
  }

  return { attempts, results, submit, check, dismiss: (key: string) => update(key, null) };
}
