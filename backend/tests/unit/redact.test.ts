import { describe, expect, it } from "vitest";
import { redactSecrets } from "../../src/security/redact.js";

describe("redactSecrets", () => {
  it("masks credentials embedded in URLs, keeping the user and host", () => {
    expect(redactSecrets("fatal: unable to access 'https://ann:ghp_abc123@github.com/org/repo.git/'")).toBe(
      "fatal: unable to access 'https://ann:***@github.com/org/repo.git/'",
    );
    expect(redactSecrets("https://github.com/org/repo.git")).toBe("https://github.com/org/repo.git");
    expect(redactSecrets("git@github.com:org/repo.git")).toBe("git@github.com:org/repo.git");
  });

  it("masks values of secret-looking options and variables", () => {
    expect(redactSecrets("node server.js --db-password=hunter2 --port=3000")).toBe("node server.js --db-password=*** --port=3000");
    expect(redactSecrets("API_KEY=abc123 npm start")).toBe("API_KEY=*** npm start");
    expect(redactSecrets('java -Dspring.datasource.password="s3 cret" -jar app.jar')).toBe(
      "java -Dspring.datasource.password=*** -jar app.jar",
    );
    expect(redactSecrets("mysql -u root --password secret123 db")).toBe("mysql -u root --password *** db");
  });

  it("leaves ordinary command lines alone", () => {
    const line = '"C:\\Program Files\\nodejs\\node.exe" node_modules/vite/bin/vite.js --port 5173 --host 127.0.0.1';
    expect(redactSecrets(line)).toBe(line);
  });
});
