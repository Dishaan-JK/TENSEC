/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("pbc_2053039192")

  // update collection data
  unmarshal({
    "name": "Users"
  }, collection)

  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("pbc_2053039192")

  // update collection data
  unmarshal({
    "name": "Login_Data"
  }, collection)

  return app.save(collection)
})
