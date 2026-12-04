/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  // The old Users collection was a Base collection with a plain-text
  // password field. Refuse to replace it if it contains records.
  const oldUsers = app.findCollectionByNameOrId("Users");
  if (app.countRecords(oldUsers.id) > 0) {
    throw new Error("Users contains records; export or migrate them before replacing the Base collection.");
  }
  app.delete(oldUsers);

  // PocketBase 0.43.0 exposes Collection and unmarshalJSON in migrations,
  // but not the newAuthCollection convenience helper.
  const authTemplate = app.findCollectionByNameOrId("_superusers");
  const accounts = new Collection();
  accounts.unmarshalJSON(authTemplate.marshalJSON());
  accounts.id = "pbc_1796280993";
  accounts.name = "Users";
  accounts.system = false;
  accounts.indexes = [];
  accounts.addIndex("idx_taskly_token_key", true, "tokenKey", "");
  accounts.addIndex("idx_taskly_email", true, "email", "email != ''");
  const emailField = accounts.fields.find((field) => field.name === "email");
  if (emailField) emailField.required = false;
  accounts.fields.add(
    new TextField({
      name: "username",
      id: "text_taskly_username",
      required: true,
      min: 4,
      max: 50,
      pattern: "^[A-Za-z0-9_.-]+$",
    }),
  );
  accounts.addIndex("idx_taskly_username", true, "username", "");
  for (const tokenConfig of [
    accounts.authToken,
    accounts.passwordResetToken,
    accounts.emailChangeToken,
    accounts.verificationToken,
    accounts.fileToken,
  ]) {
    tokenConfig.secret = $security.randomString(50);
  }
  accounts.createRule = "";
  accounts.listRule = "id = @request.auth.id";
  accounts.viewRule = "id = @request.auth.id";
  accounts.updateRule = "id = @request.auth.id";
  accounts.deleteRule = "id = @request.auth.id";
  accounts.authRule = "";
  accounts.passwordAuth = { enabled: true, identityFields: ["username"] };
  accounts.authToken.duration = 3600;
  app.save(accounts);

  const tasks = app.findCollectionByNameOrId("Task_Data");
  tasks.fields.add(
    new DateField({
      name: "Start_Date",
      id: "date_taskly_start",
      required: false,
    }),
  );
  tasks.fields.add(
    new SelectField({
      name: "Priority",
      id: "select_taskly_priority",
      maxSelect: 1,
      values: ["Low", "Medium", "High"],
      required: true,
    }),
  );
  tasks.fields.add(
    new NumberField({
      name: "Progress",
      id: "number_taskly_progress",
      min: 0,
      max: 100,
      required: true,
    }),
  );
  tasks.fields.add(
    new RelationField({
      name: "owner",
      id: "relation_taskly_owner",
      collectionId: accounts.id,
      cascadeDelete: true,
      maxSelect: 1,
      required: false,
    }),
  );
  tasks.listRule = "owner = @request.auth.id";
  tasks.viewRule = "owner = @request.auth.id";
  tasks.createRule = "owner = @request.auth.id";
  tasks.updateRule = "owner = @request.auth.id";
  tasks.deleteRule = "owner = @request.auth.id";
  app.save(tasks);
}, (app) => {
  const accounts = app.findCollectionByNameOrId("Users");
  const tasks = app.findCollectionByNameOrId("Task_Data");
  if (
    app.countRecords(accounts.id) > 0 ||
    app.countRecords(tasks.id) > 0
  ) {
    throw new Error(
      "Refusing rollback while user or task records exist; preserve account and task data.",
    );
  }

  tasks.fields.removeById("relation_taskly_owner");
  tasks.fields.removeById("date_taskly_start");
  tasks.fields.removeById("select_taskly_priority");
  tasks.fields.removeById("number_taskly_progress");
  // Leave tasks locked after rollback; reopening ownerless tasks is unsafe.
  tasks.listRule = null;
  tasks.viewRule = null;
  tasks.createRule = null;
  tasks.updateRule = null;
  tasks.deleteRule = null;
  app.save(tasks);
  app.delete(accounts);

  app.save(new Collection({
    id: "pbc_2053039192",
    name: "Users",
    type: "base",
    system: false,
    fields: [
      {
        type: "text", name: "id", id: "text3208210256", system: true,
        required: true, primaryKey: true, min: 15, max: 15,
        pattern: "^[a-z0-9]+$", autogeneratePattern: "[a-z0-9]{15}",
      },
      {
        type: "text", name: "Username", id: "text19424289",
        min: 4, max: 50, required: false,
      },
      {
        type: "text", name: "password", id: "text901924565",
        max: 50, required: false, pattern: "^[^\\s]*[A-Za-z][^\\s]*$",
      },
      {
        type: "autodate", name: "created", id: "autodate2990389176",
        onCreate: true, onUpdate: false,
      },
      {
        type: "autodate", name: "updated", id: "autodate3332085495",
        onCreate: true, onUpdate: true,
      },
    ],
    indexes: [],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
});
