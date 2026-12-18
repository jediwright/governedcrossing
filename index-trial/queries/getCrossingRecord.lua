local db = require("happyview.db")

local COLLECTION = "org.governedcrossing.temp.crossingRecord"

function handle(input, ctx)
  local row = db.get(input.uri)
  if row == nil or row.collection ~= COLLECTION then
    return { found = false }
  end
  return { found = true, entry = row }
end
