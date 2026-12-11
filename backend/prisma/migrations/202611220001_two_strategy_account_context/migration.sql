-- Development candidate only. Not authorized against the normal FAMS database.
CREATE TABLE IF NOT EXISTS PlatformCandidateMutex (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
INSERT OR IGNORE INTO PlatformCandidateMutex(id,value) VALUES(1,0);
CREATE TABLE IF NOT EXISTS PlatformAccountContext (
  principalId TEXT NOT NULL, accountId TEXT NOT NULL, revision INTEGER NOT NULL, dataJson TEXT NOT NULL,
  PRIMARY KEY(principalId,accountId)
);
CREATE TABLE IF NOT EXISTS PlatformAccountEntity (
  principalId TEXT NOT NULL, accountId TEXT NOT NULL, kind TEXT NOT NULL, entityId TEXT NOT NULL, dataJson TEXT NOT NULL,
  PRIMARY KEY(principalId,accountId,kind,entityId)
);
