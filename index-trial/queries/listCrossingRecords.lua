local db = require("happyview.db")

function handle(input, ctx)
  local q = db.records("org.governedcrossing.temp.crossingRecord")
  if input.target then
    q = q:where("crossingCompletion.crossingTargetURI", "=", input.target)
  end
  if input.recordId then
    q = q:where("recordId", "=", input.recordId)
  end
  if input.upstream then
    q = q:where("chainReference.recordId", "=", input.upstream)
  end
  if input.emittedBy then
    q = q:where("emittedBy", "=", input.emittedBy)
  end
  return q:limit(input.limit or 25):cursor(input.cursor):run()
end
