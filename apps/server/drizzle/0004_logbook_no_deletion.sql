-- The Logbook never deletes data. Only an unsubmitted draft may be discarded,
-- with its rows; revisions, addenda and events are append-only. The link
-- tables of tags, affected teams and related entries change when an update
-- is edited (every revision keeps a copy), so they are not covered.

CREATE FUNCTION logbook_forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The Logbook never deletes rows from %', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION logbook_forbid_entry_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Only unsubmitted drafts can be deleted, not % entries', OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
-- Rows that belong to a draft may be deleted together with it.
CREATE FUNCTION logbook_forbid_delete_unless_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM logbook_entries e WHERE e.id = OLD.entry_id AND e.status = 'draft') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'The Logbook never deletes rows from %', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION logbook_forbid_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER logbook_entries_no_delete BEFORE DELETE ON logbook_entries FOR EACH ROW EXECUTE FUNCTION logbook_forbid_entry_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_participants_no_delete BEFORE DELETE ON logbook_participants FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete_unless_draft();
--> statement-breakpoint
CREATE TRIGGER logbook_decisions_no_delete BEFORE DELETE ON logbook_decisions FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete_unless_draft();
--> statement-breakpoint
CREATE TRIGGER logbook_proposals_no_delete BEFORE DELETE ON logbook_proposals FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete_unless_draft();
--> statement-breakpoint
CREATE TRIGGER logbook_versions_no_delete BEFORE DELETE ON logbook_versions FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete_unless_draft();
--> statement-breakpoint
CREATE TRIGGER logbook_tags_no_delete BEFORE DELETE ON logbook_tags FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_responses_no_delete BEFORE DELETE ON logbook_responses FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_outcomes_no_delete BEFORE DELETE ON logbook_outcomes FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_revisions_no_delete BEFORE DELETE ON logbook_revisions FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_revisions_no_update BEFORE UPDATE ON logbook_revisions FOR EACH ROW EXECUTE FUNCTION logbook_forbid_update();
--> statement-breakpoint
CREATE TRIGGER logbook_addenda_no_delete BEFORE DELETE ON logbook_addenda FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_addenda_no_update BEFORE UPDATE ON logbook_addenda FOR EACH ROW EXECUTE FUNCTION logbook_forbid_update();
--> statement-breakpoint
CREATE TRIGGER logbook_events_no_delete BEFORE DELETE ON logbook_events FOR EACH ROW EXECUTE FUNCTION logbook_forbid_delete();
--> statement-breakpoint
CREATE TRIGGER logbook_events_no_update BEFORE UPDATE ON logbook_events FOR EACH ROW EXECUTE FUNCTION logbook_forbid_update();
