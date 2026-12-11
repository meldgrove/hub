/** The keys of projects and tasks in the shared index: `project-<id>` and `task-<id>`. */
export const projectKey = (id: string) => `project-${id}`;
export const taskKey = (id: string) => `task-${id}`;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY = new RegExp(`^(project|task)-(${UUID})$`, "i");

export function parseKey(key: string): { kind: "project" | "task"; id: string } | null {
  const match = KEY.exec(key);
  return match ? { kind: match[1]!.toLowerCase() as "project" | "task", id: match[2]!.toLowerCase() } : null;
}
