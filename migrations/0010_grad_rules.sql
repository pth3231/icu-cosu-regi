-- Graduation rules by entry year, edited by the admin. `parseRules` in src/grad/rules.ts checks the body.
CREATE TABLE grad_rules (
  entry_year INTEGER PRIMARY KEY CHECK (entry_year BETWEEN 2008 AND 2100),
  body       TEXT NOT NULL CHECK (json_valid(body) AND length(body) <= 65536),
  source_url TEXT NOT NULL CHECK (source_url LIKE 'https://%' AND length(source_url) <= 300),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT, WITHOUT ROWID;

INSERT INTO grad_rules (entry_year, body, source_url) VALUES (2025, '{
"total":130,
"required":["GEX001"],
"thesis":["STH391"],
"lines":[{"id":"pe","label":"Health and Physical Education","min":2,"match":{"codes":[],"prefixes":["HPE"]}}],
"tracks":[
{"id":"ela3","name":"English for Liberal Arts, Stream 3","lines":[
{"id":"ela","label":"English for Liberal Arts","min":22,"match":{"codes":[],"prefixes":["ELA"]}},
{"id":"ge","label":"General Education","min":18,"match":{"codes":[],"prefixes":["GEN","GES","GEH","GEX","GEL"]}}]},
{"id":"jlp35","name":"Japanese Language Program, 35 credits","lines":[
{"id":"jlp","label":"Japanese Language Program","min":35,"match":{"codes":[],"prefixes":["JLP"]}},
{"id":"ge","label":"General Education","min":12,"match":{"codes":[],"prefixes":["GEN","GES","GEH","GEX","GEL"]}}]},
{"id":"other","name":"Another stream or level","lines":[]}],
"foundation":{"min":18,"codes":[]},
"patterns":{
"single":[{"foundation":6,"area":21,"thesis":9}],
"majorMinor":[{"foundation":6,"area":21,"thesis":9},{"foundation":6,"area":15,"thesis":0}],
"double":[{"foundation":6,"area":21,"thesis":9},{"foundation":6,"area":30,"thesis":0}]},
"majors":[
{"id":"american-studies","name":"American Studies","foundation":[],"area":[]},
{"id":"art-cultural-heritage","name":"Art and Cultural Heritage","foundation":[],"area":[]},
{"id":"asian-studies","name":"Asian Studies","foundation":[],"area":[]},
{"id":"biology","name":"Biology","foundation":[],"area":[]},
{"id":"business","name":"Business","foundation":[],"area":[]},
{"id":"chemistry","name":"Chemistry","foundation":[],"area":[]},
{"id":"cultural-anthropology","name":"Cultural Anthropology","foundation":[],"area":[]},
{"id":"development-studies","name":"Development Studies","foundation":[],"area":[]},
{"id":"economics","name":"Economics","foundation":[],"area":[]},
{"id":"education","name":"Education","foundation":[],"area":[]},
{"id":"environmental-studies","name":"Environmental Studies","foundation":[],"area":[]},
{"id":"gender-sexuality-studies","name":"Gender and Sexuality Studies","foundation":[],"area":[]},
{"id":"global-studies","name":"Global Studies","foundation":[],"area":[]},
{"id":"history","name":"History","foundation":[],"area":[]},
{"id":"information-science","name":"Information Science","foundation":[],"area":[]},
{"id":"international-relations","name":"International Relations","foundation":[],"area":[]},
{"id":"japan-studies","name":"Japan Studies","foundation":[],"area":[]},
{"id":"language-education","name":"Language Education","foundation":[],"area":[]},
{"id":"law","name":"Law","foundation":[],"area":[]},
{"id":"linguistics","name":"Linguistics","foundation":[],"area":[]},
{"id":"literature","name":"Literature","foundation":[],"area":[]},
{"id":"mathematics","name":"Mathematics","foundation":[],"area":[]},
{"id":"media-communication-culture","name":"Media, Communication, and Culture","foundation":[],"area":[]},
{"id":"music","name":"Music","foundation":[],"area":[]},
{"id":"peace-studies","name":"Peace Studies","foundation":[],"area":[]},
{"id":"philosophy-religion","name":"Philosophy and Religion","foundation":[],"area":[]},
{"id":"physics","name":"Physics","foundation":[],"area":[]},
{"id":"politics","name":"Politics","foundation":[],"area":[]},
{"id":"psychology","name":"Psychology","foundation":[],"area":[]},
{"id":"public-policy","name":"Public Policy","foundation":[],"area":[]},
{"id":"sociology","name":"Sociology","foundation":[],"area":[]}]
}', 'https://www.icu.ac.jp/en/academics/undergraduate/requirements/');

INSERT INTO grad_rules (entry_year, body, source_url)
SELECT 2026, body, source_url FROM grad_rules WHERE entry_year = 2025;
