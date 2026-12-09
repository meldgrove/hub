// Creates an empty hub_e2e database on the PostgreSQL of compose.dev.yaml.
import pg from "pg";

const client = new pg.Client({ connectionString: "postgres://hub:hub@localhost:55460/postgres" });
await client.connect();
await client.query("drop database if exists hub_e2e with (force)");
await client.query("create database hub_e2e");
await client.end();
