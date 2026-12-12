import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env";
import { assertCurrentData, migrationsFolder } from "./migrate";

// A separate, randomly named database on the disposable integration server.
// Never run a downgrade or an upgrade against the app's own database.
const database = "hub_upgrade_" + randomUUID().replaceAll("-", "");
const admin = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const connectionString = Object.assign(new URL(TEST_DATABASE_URL), { pathname: "/" + database }).href;
let db: pg.Pool;
const sqlFile = (name: string) => readFile(path.join(migrationsFolder(), name), "utf8");
const migration = () => sqlFile("0025_retire_projects.sql").then((sql) => db.query(sql));

beforeEach(async () => {
  db = new pg.Pool({ connectionString });
  await admin.query(`CREATE DATABASE ${database}`);
  for (const name of (await readdir(migrationsFolder())).sort()) {
    if (name.endsWith(".sql") && name < "0025") await db.query(await sqlFile(name));
  }
}, 30000);
afterEach(async () => {
  await db.end();
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
});
afterAll(async () => {
  await admin.end();
});

const owner = randomUUID(),
  other = randomUUID(),
  outsider = randomUUID(),
  meeting = randomUUID(),
  project = randomUUID();
const open = randomUUID(),
  done = randomUUID(),
  removed = randomUUID(),
  privateId = randomUUID(),
  orphan = randomUUID();
const generated = `From the meeting log "Weekly": https://hub.example.org/meetings/${meeting}`;

async function seed() {
  await db.query(`
 BEGIN;
 INSERT INTO users (id,name,email,role) VALUES
 ('${owner}','Owner','owner@example.org','member'), ('${other}','Other','other@example.org','member'),
 ('${outsider}','Admin','admin@example.org','admin');
 INSERT INTO meetings (id,series_key,title,starts_at,ends_at,created_by,notes,transcript)
 VALUES ('${meeting}','recurring','Weekly',now(),now(),'${owner}','Keep these notes','Keep this transcript');
 INSERT INTO meeting_decisions (meeting_id,text,created_by) VALUES ('${meeting}','Keep this decision','${owner}');
 INSERT INTO projects (id,name,status,owner_id,created_by) VALUES ('${project}','Independent work','active','${owner}','${owner}');
 INSERT INTO project_members (project_id,user_id) VALUES ('${project}','${other}');
 INSERT INTO project_tasks (id,title,description,created_by,assignee_id,status,priority,project_id) VALUES
 ('${open}','Erase open','${generated}','${owner}','${other}','todo','normal',null),
 ('${done}','Erase moved and edited','Changed','${owner}',null,'done','normal','${project}'),
 ('${removed}','Erase detached','${generated}','${owner}','${other}','todo','normal',null),
 ('${privateId}','Private work','','${owner}','${other}','todo','high',null),
 ('${orphan}','Erase old orphan','From the meeting log "Gone": https://hub.example.org/meetings/${randomUUID()}','${owner}',null,'done','normal',null),
 (gen_random_uuid(),'Ordinary work','','${other}',null,'done','low','${project}');
 INSERT INTO project_events (task_id,project_id,action,actor_id)
 SELECT id,CASE WHEN id = '${done}' THEN NULL ELSE project_id END,'task.created',created_by FROM project_tasks;
 INSERT INTO project_events(task_id,project_id,action,actor_id,changes)
 VALUES ('${done}','${project}','task.updated','${owner}',jsonb_build_object(
   'title',jsonb_build_object('from','Erase completed','to','Erase moved and edited'),
   'description',jsonb_build_object('from','${generated}','to','Changed'),
   'assigneeId',jsonb_build_object('from','${other}','to',null),
   'dueDate',jsonb_build_object('from',current_date,'to',null)));
 INSERT INTO project_comments (task_id,author_id,text,hidden_at) VALUES ('${privateId}','${owner}','Hidden comment',now());
 INSERT INTO project_comments (task_id,author_id,text) VALUES ('${open}','${owner}','Erase comment'),('${privateId}','${other}','Private comment');
 INSERT INTO meeting_tasks (meeting_id,title,project_task_id,created_by) VALUES
 ('${meeting}','Erase open','${open}','${owner}'),('${meeting}','Erase completed','${done}','${owner}'),
 ('${meeting}','Erase unlinked',null,'${other}');
 INSERT INTO meeting_events (meeting_id,actor_id,action,"after") VALUES
 ('${meeting}','${owner}','task.added','Erase detached'),('${meeting}','${owner}','task.removed','Erase detached'),
 ('${meeting}','${owner}','log.changed','Keep history');
 INSERT INTO knowledge_documents(source,key,type,title,path,body,content_hash,metadata) VALUES
 ('projects','task:1','task','Erase open','/projects/tasks/T-1','Erase open','old','{}'),
 ('meetings','${meeting}','meeting','Weekly','/meetings/${meeting}','Erase detached','old','{"tasks":1}'),
 ('logbook','other','decision','Keep index','/logbook','Keep index','new','{}');
 CREATE TABLE knowledge_passages (document_id uuid REFERENCES knowledge_documents(id) ON DELETE CASCADE);
 INSERT INTO knowledge_passages SELECT id FROM knowledge_documents;
 INSERT INTO knowledge_queue(source,key) VALUES ('projects','task:1'),('meetings','stale'),('logbook','keep');
 INSERT INTO settings (key,value) VALUES ('modules','{"off":["projects","brief"]}'),('knowledge','{"versions":{"projects":1,"meetings":1,"logbook":2}}');
 INSERT INTO briefs (user_id,date,status,summary) VALUES ('${other}',current_date,'ready','Erase open'),('${outsider}',current_date,'ready','Unrelated brief');
 INSERT INTO briefs (user_id,date,status,summary,points) VALUES ('${owner}',current_date,'ready','Erase linked brief','[{"url":"/projects/tasks/T-1"}]');
 INSERT INTO agent_activity(actor,channel,action,query) VALUES ('member','app','fetch','projects:task:1');
 COMMIT;
 `);
}

describe("retiring project work and meeting action items", () => {
  it("leaves a fresh database without an archive or retired tables", async () => {
    await migration();
    await assertCurrentData(db);
    expect((await db.query("SELECT to_regclass('hub_retired_work.records') AS archived")).rows).toEqual([
      { archived: null },
    ]);
  });

  it("stops on inconsistent ownership, duplicate links and unresolved orphans with no partial deletions", async () => {
    await seed();
    await expect(assertCurrentData(db)).rejects.toThrow("Old project");
    await db.query("UPDATE meeting_tasks SET created_by=$1 WHERE project_task_id=$2", [other, open]);
    await expect(migration()).rejects.toThrow("Ambiguous meeting action");
    await db.query("UPDATE meeting_tasks SET created_by=$1 WHERE project_task_id=$2", [owner, open]);
    await db.query("UPDATE meeting_tasks SET project_task_id=$1 WHERE project_task_id=$2", [open, done]);
    await expect(migration()).rejects.toThrow("Ambiguous meeting action");
    await db.query("UPDATE meeting_tasks SET project_task_id=$1 WHERE title='Erase completed'", [done]);
    await expect(migration()).rejects.toThrow("Unverified orphan");
    expect((await db.query("SELECT FROM project_tasks")).rowCount).toBe(6);
    expect((await db.query("SELECT FROM meeting_tasks")).rowCount).toBe(3);
    await db.query(
      "CREATE TABLE hub_orphan_review(task_id uuid primary key,creator_id uuid not null,generated boolean not null)",
    );
    await db.query("INSERT INTO hub_orphan_review VALUES ($1,$2,true)", [orphan, other]);
    await expect(migration()).rejects.toThrow("Invalid orphan classification");
    await db.query("UPDATE meeting_tasks SET project_task_id=$1 WHERE project_task_id=$2", [privateId, open]);
    await expect(migration()).rejects.toThrow("Ambiguous meeting action");
  });

  it("keeps notes and independent work with its permissions, invalidates generated content, and is safe to repeat", async () => {
    await seed();
    await db.query(
      "CREATE TABLE hub_orphan_review(task_id uuid primary key,creator_id uuid not null,generated boolean not null)",
    );
    await db.query("INSERT INTO hub_orphan_review VALUES ($1,$2,true)", [orphan, owner]);
    const notes = async () =>
      (await db.query("SELECT m.*,d.text FROM meetings m JOIN meeting_decisions d ON d.meeting_id=m.id"))
        .rows;
    const before = await notes();
    await migration();
    await migration();
    await assertCurrentData(db);
    expect(await notes()).toEqual(before);
    expect((await db.query('SELECT "after" FROM meeting_events')).rows).toEqual([{ after: "Keep history" }]);
    expect((await db.query("SELECT summary FROM briefs")).rows).toEqual([{ summary: "Unrelated brief" }]);
    expect((await db.query("SELECT query FROM agent_activity")).rows).toEqual([{ query: null }]);
    expect((await db.query("SELECT source FROM knowledge_documents")).rows).toEqual([{ source: "logbook" }]);
    expect((await db.query("SELECT source FROM knowledge_queue ORDER BY source")).rows).toEqual([
      { source: "logbook" },
      { source: "meetings" },
    ]);
    expect((await db.query("SELECT FROM knowledge_passages")).rowCount).toBe(1);
    expect((await db.query("SELECT value FROM settings WHERE key='modules'")).rows[0].value).toEqual({
      off: ["brief"],
    });
    const all = (await db.query("SELECT * FROM hub_retired_work.records")).rows;
    expect(all).toHaveLength(3);
    expect(JSON.stringify(all)).not.toContain("Erase");
    expect(all.find((r) => r.id === project)).toMatchObject({
      owner_id: owner,
      payload: { members: [{ user_id: other }] },
    });
    expect(all.find((r) => r.id === privateId)).toMatchObject({
      owner_id: other,
      creator_id: owner,
      visibility: "private",
      payload: {
        comments: expect.arrayContaining([
          expect.objectContaining({ text: "Private comment" }),
          expect.objectContaining({ text: "Hidden comment" }),
        ]),
        history: [{ action: "task.created" }],
      },
    });
    const script = await readFile(
      new URL("../../../../scripts/read-retired-work.sql", import.meta.url),
      "utf8",
    );
    const query = script.split("\\if :have_records")[1]!.split("\\endif")[0]!.replace(":'person_id'", "$1");
    const read = async (id: string) => (await db.query(query, [id])).rows;
    expect(await read(owner)).toHaveLength(3);
    expect(await read(other)).toHaveLength(3);
    expect(JSON.stringify(await read(other))).toContain("Private comment");
    expect(JSON.stringify(await read(other))).not.toContain("Hidden comment");
    expect(await read(outsider)).toHaveLength(2);
    expect(JSON.stringify(await read(outsider))).not.toContain("Private");
    await db.query("UPDATE users SET role=null WHERE id=$1", [other]);
    expect(await read(other)).toEqual([]);
    // A restored table with a newer migration ledger must never reach the web or worker.
    await db.query("UPDATE knowledge_documents SET source='meetings',metadata='{\"tasks\":0}'");
    await expect(assertCurrentData(db)).rejects.toThrow("Old project");
    await db.query("DELETE FROM knowledge_documents");
    await db.query("CREATE TABLE meeting_tasks (id uuid)");
    await expect(assertCurrentData(db)).rejects.toThrow("Old project");
  });
});
