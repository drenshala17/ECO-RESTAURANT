import bcrypt from "bcrypt";
import { neon } from "@neondatabase/serverless";
import nextEnv from "@next/env";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const { loadEnvConfig } = nextEnv;

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
      reject(new Error("Ky skript duhet ekzekutuar në një terminal interaktiv."));
      return;
    }

    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Veprimi u anulua."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = Array.from(value).slice(0, -1).join("");
        } else if (character >= " ") {
          value += character;
        }
      }
    };

    stdout.write(label);
    stdin.setEncoding("utf8");
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function main() {
  loadEnvConfig(process.cwd());
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL duhet konfiguruar në environment.");
  }

  const terminal = createInterface({ input: stdin, output: stdout });
  let firstName;
  let lastName;
  let email;
  let displayName;
  let role;
  try {
    firstName = (await terminal.question("Emri: ")).trim();
    lastName = (await terminal.question("Mbiemri: ")).trim();
    email = (await terminal.question("Email: ")).trim().toLowerCase();
    displayName = (await terminal.question("Emri i shfaqur në staf: ")).trim();
    role = (await terminal.question("Roli (chef/owner): ")).trim();
  } finally {
    terminal.close();
  }

  if (
    !firstName ||
    firstName.length > 100 ||
    !lastName ||
    lastName.length > 100 ||
    !email ||
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !displayName ||
    displayName.length > 200 ||
    (role !== "chef" && role !== "owner")
  ) {
    throw new Error("Të dhënat e stafit janë të pavlefshme.");
  }

  let password = await promptHidden("Fjalëkalimi (input i fshehur): ");
  const confirmation = await promptHidden("Përsërit fjalëkalimin: ");
  if (password !== confirmation) {
    throw new Error("Fjalëkalimet nuk përputhen.");
  }
  if (
    Array.from(password).length < 12 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error(
      "Fjalëkalimi duhet të ketë të paktën 12 karaktere dhe jo më shumë se 72 bajte.",
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);
  password = "";
  const sql = neon(databaseUrl);
  const rows = await sql.query(
    `WITH new_staff AS (
       INSERT INTO users
         (first_name, last_name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       RETURNING id
     )
     INSERT INTO staff_profiles (user_id, display_name, is_active)
     SELECT id, $6, TRUE FROM new_staff
     RETURNING user_id`,
    [firstName, lastName, email, passwordHash, role, displayName],
  );

  if (rows.length !== 1) {
    throw new Error("Llogaria e stafit nuk u krijua.");
  }

  stdout.write(`U krijua llogaria aktive për rolin ${role}.\n`);
}

main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Krijimi i llogarisë dështoi.",
  );
  process.exitCode = 1;
});
