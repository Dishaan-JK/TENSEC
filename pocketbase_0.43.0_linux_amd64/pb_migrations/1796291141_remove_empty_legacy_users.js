/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  // This is a one-time cleanup for databases that ran the earlier migration.
  // Fresh databases will not have this collection, so nothing needs removal.
  const legacyUsers = app
    .findAllCollections()
    .find((collection) => collection && collection.name === "Legacy_Users");

  if (!legacyUsers) return;
  if (app.countRecords(legacyUsers.id) > 0) {
    throw new Error("Legacy_Users contains records; export them before removing the collection.");
  }
  app.delete(legacyUsers);
}, () => {
  throw new Error("This legacy-collection cleanup is forward-only.");
});
