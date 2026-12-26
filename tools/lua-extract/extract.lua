-- Extract data from KOG Lua 5.1 bytecode files by executing them with recording stubs.
-- Usage: lua extract.lua <output_dir> <file1> <file2> ...
local outdir = arg[1]

local function json_escape(s)
  return s:gsub('[%z\1-\31\\"]', function(c)
    if c == '"' then return '\\"' end
    if c == '\\' then return '\\\\' end
    if c == '\n' then return '\\n' end
    if c == '\r' then return '\\r' end
    if c == '\t' then return '\\t' end
    return string.format('\\u%04x', c:byte())
  end)
end

local function is_stub(v)
  return type(v) == "table" and getmetatable(v) ~= nil and getmetatable(v).__els_stub == true
end

local function serialize(v, seen, depth)
  depth = depth or 0
  if depth > 40 then return '"<max-depth>"' end
  local t = type(v)
  if t == "number" then
    if v ~= v then return '"<nan>"' end
    if v == math.huge then return '"<inf>"' end
    if v == -math.huge then return '"<-inf>"' end
    return string.format("%.17g", v)
  elseif t == "string" then
    return '"' .. json_escape(v) .. '"'
  elseif t == "boolean" then
    return tostring(v)
  elseif t == "function" then
    local name = debug.getinfo(v, "n").name or "?"
    return string.format('{"$fn":%q}', name)
  elseif t == "table" then
    if is_stub(v) then return string.format('{"$stub":%q}', tostring(v)) end
    seen = seen or {}
    if seen[v] then return '"<cycle>"' end
    seen[v] = true
    local parts = {}
    local n = 0
    for k, val in pairs(v) do
      n = n + 1
      if n > 5000 then parts[#parts+1] = '"$truncated":true'; break end
      parts[#parts+1] = serialize(tostring(k), seen, depth+1) .. ":" .. serialize(val, seen, depth+1)
    end
    seen[v] = nil
    return "{" .. table.concat(parts, ",") .. "}"
  else
    return string.format('{"$%s":%q}', t, tostring(v))
  end
end

local calls = {}
local function mkstub(name)
  local obj = {}
  return setmetatable(obj, {
    __els_stub = true,
    __call = function(t, ...)
      calls[#calls+1] = {name = name, args = {...}}
      return mkstub(name .. "()")
    end,
    __index = function(t, k) return mkstub(name .. "." .. tostring(k)) end,
    __add = function() return 0 end, __sub = function() return 0 end,
    __mul = function() return 0 end, __div = function() return 0 end,
    __mod = function() return 0 end, __pow = function() return 0 end,
    __unm = function() return 0 end,
    __concat = function(a, b) return tostring(a) .. tostring(b) end,
    __eq = function() return false end,
    __lt = function() return false end, __le = function() return false end,
    __tostring = function() return "<stub " .. name .. ">" end,
    __len = function() return 0 end,
  })
end

setmetatable(_G, {__index = function(t, k)
  local s = mkstub(tostring(k))
  rawset(t, k, s)
  return s
end})

local function snapshot()
  local s = {}
  for k, v in pairs(_G) do s[k] = v end
  return s
end

local function serialize_calls(list)
  local parts = {}
  for i, c in ipairs(list) do
    local ap = {}
    for j, a in ipairs(c.args) do ap[#ap+1] = serialize(a) end
    parts[#parts+1] = string.format('{"fn":%q,"args":[%s]}', c.name, table.concat(ap, ","))
  end
  return "[" .. table.concat(parts, ",") .. "]"
end

local files = {}
if arg[2] == "--list" then
  for line in io.lines(arg[3]) do
    line = line:gsub("%s+$", "")
    if line ~= "" then files[#files+1] = line end
  end
else
  for fi = 2, #arg do files[#files+1] = arg[fi] end
end
local total, ok_count, fail_count = 0, 0, 0
for fi = 1, #files do
  local file = files[fi]
  total = total + 1
  calls = {}
  local before = snapshot()
  local chunk, lerr = loadfile(file)
  local run_ok, run_err = false, nil
  if chunk then run_ok, run_err = pcall(chunk) end
  -- collect new/changed globals
  local gparts = {}
  for k, v in pairs(_G) do
    if before[k] ~= v and not is_stub(v) then
      gparts[#gparts+1] = serialize(tostring(k)) .. ":" .. serialize(v)
    end
  end
  local base = file:match("([^/\\]+)$") or file
  local out = outdir .. "/" .. base .. ".json"
  local fh = io.open(out, "w")
  if fh then
    fh:write(string.format('{"file":%q,"ok":%s,"error":%s,"globals":{%s},"calls":%s}',
      base, tostring(run_ok), run_err and string.format("%q", tostring(run_err)) or "null",
      table.concat(gparts, ","), serialize_calls(calls)))
    fh:close()
  end
  if run_ok then ok_count = ok_count + 1 else fail_count = fail_count + 1 end
  if total % 200 == 0 then io.stderr:write(string.format("progress %d/%d ok=%d fail=%d\n", total, #files, ok_count, fail_count)) end
end
io.stderr:write(string.format("DONE total=%d ok=%d fail=%d\n", total, ok_count, fail_count))
