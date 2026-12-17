import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ChangeSet } from "@hub/shared/api/handbook/changes";
import { defineMessages, useT } from "@/i18n";
import { ApiError, api, errorMessage } from "../api";
import { ChangeSetDialog } from "./change-set-dialog";
import { refreshHandbook } from "./queries";

const messages = defineMessages({
  en: {
    saved: "Saved in change set #{number}",
    sent: "Sent for review as change set #{number}",
  },
  de: {
    saved: "Im Änderungspaket #{number} gespeichert",
    sent: "Als Änderungspaket #{number} zur Prüfung gesendet",
  },
});

/**
 * Saves what someone wrote as a suggestion: into the change set it belongs to, or into a new one.
 * A new one asks for its title first (`dialog`), and is sent for review once the change is in it:
 * until then nobody else sees it. When sending fails, its page still offers "Submit for review".
 */
export function useSuggestion(input: {
  space: string;
  /** The change set to save into; null: a new one. */
  changeSet: number | null;
  defaultTitle?: string;
  /** Puts the change into the change set; false when the person has to settle something first. */
  put: (number: number) => Promise<boolean>;
  /** The server's messages about the page's fields; undefined when a save starts. */
  onFields: (fields: Record<string, string> | undefined) => void;
  onSaved: (number: number) => void;
}) {
  const t = useT(messages);
  const client = useQueryClient();
  const [number, setNumber] = useState(input.changeSet);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [errors, setErrors] = useState<Record<string, string> | undefined>();
  const unsent = useRef(false);

  const send = async (number: number) => {
    unsent.current = false;
    try {
      await api.post<ChangeSet>(`/change-sets/${number}/submit`, {});
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  };

  const saveInto = async (number: number) => {
    setSaving(true);
    input.onFields(undefined);
    try {
      if (!(await input.put(number))) return;
      const sent = unsent.current && (await send(number));
      await refreshHandbook(client);
      toast.success(t(sent ? "sent" : "saved", { number }));
      input.onSaved(number);
    } catch (error) {
      if (error instanceof ApiError && error.fields) input.onFields(error.fields);
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const create = async (value: { title: string; description: string }) => {
    setSaving(true);
    setErrors(undefined);
    try {
      const created = await api.post<ChangeSet>("/change-sets", { space: input.space, ...value });
      unsent.current = true;
      setNumber(created.number);
      setAsking(false);
      await saveInto(created.number);
    } catch (error) {
      if (error instanceof ApiError && error.fields) setErrors(error.fields);
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  return {
    /** The change set that has the change, or gets it with the next save. */
    number,
    saving,
    save: async () => (number === null ? setAsking(true) : saveInto(number)),
    dialog: asking ? (
      <ChangeSetDialog
        open
        onOpenChange={setAsking}
        defaultTitle={input.defaultTitle}
        pending={saving}
        errors={errors}
        onSubmit={(value) => void create(value)}
      />
    ) : null,
  };
}
