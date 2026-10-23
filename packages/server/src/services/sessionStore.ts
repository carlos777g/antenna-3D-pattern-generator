import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { SessionDocument } from "schema";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sessionPath(directory: string, id: string): string {
  if (!SESSION_ID.test(id)) {
    throw new Error("invalid session id");
  }
  return join(resolve(directory), `${id}.json`);
}

export async function saveSession(
  directory: string,
  id: string,
  document: SessionDocument,
): Promise<void> {
  const target = sessionPath(directory, id);
  await mkdir(resolve(directory), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(document, null, 2), "utf8");
  await rename(temporary, target);
}

export async function loadSession(
  directory: string,
  id: string,
): Promise<SessionDocument | null> {
  const target = sessionPath(directory, id);
  try {
    const contents = await readFile(target, "utf8");
    return JSON.parse(contents) as SessionDocument;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}
