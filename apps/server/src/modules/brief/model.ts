import { AGENDA_SOURCE_MODULES } from "@hub/shared/api/agenda";
import { BRIEF_SOURCES, type BriefSource } from "@hub/shared/api/brief";
import { aiClient, AiError, type AiClient, type AiConnection } from "../../ai";
import { activeModules } from "../../core/modules";
import { getDb } from "../../db/client";
import { preferencesOf } from "./store";

/** A queued pick, slow source or correction round may outlive the person's permission. */
export function briefClient(
  connection: AiConnection,
  userId: string,
  sources: readonly BriefSource[],
  emailPreviews: boolean,
): AiClient {
  const client = aiClient(connection);
  return {
    async chatJson(request) {
      const db = getDb();
      const [active, preferences] = await Promise.all([activeModules(db), preferencesOf(db, userId)]);
      const allowed = preferences.sources ?? BRIEF_SOURCES;
      if (
        !active.has("brief") ||
        !preferences.enabled ||
        sources.some((source) => !allowed.includes(source) || !active.has(AGENDA_SOURCE_MODULES[source])) ||
        (sources.includes("gmail") && emailPreviews && !preferences.emailPreviews)
      )
        throw new AiError("unavailable", "Brief settings changed");
      return client.chatJson(request);
    },
  };
}
