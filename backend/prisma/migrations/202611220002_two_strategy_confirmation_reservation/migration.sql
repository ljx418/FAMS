-- Apply only to a disposable candidate after account-context migration.
CREATE TABLE IF NOT EXISTS PlatformAccountCommand (
  principalId TEXT NOT NULL, commandKey TEXT NOT NULL, accountId TEXT NOT NULL, requestHash TEXT NOT NULL, resultJson TEXT NOT NULL,
  PRIMARY KEY(principalId,commandKey)
);
CREATE TABLE IF NOT EXISTS PlatformAccountAudit (
  id TEXT PRIMARY KEY, principalId TEXT NOT NULL, accountId TEXT NOT NULL, action TEXT NOT NULL,
  payloadHash TEXT NOT NULL, beforeHash TEXT NOT NULL, afterHash TEXT NOT NULL, confirmationJson TEXT, recordedAt TEXT NOT NULL
);
