-- 070: Sales SOPs in the CRM (Dev, 2026-12-10): "add SOP docs into the sales
-- CRM ... for the meetings themselves and how to handle leads, how to take
-- leads forward ... let's build it first and then obviously we'll add."
-- Three empty starter articles in crm_help_articles, category 'sops', for the
-- team to write. Idempotent: each is inserted only if that title is missing.

INSERT INTO crm_help_articles (title, category, content, order_index)
SELECT v.title, 'sops', v.content, v.ord
  FROM (VALUES
    ('How to run a meeting', 1,
     E'_Not written yet._ An admin writes this in Help → Admin (category "Sales SOPs").\n\nWhat this SOP should cover: before the meeting, during it, and what to log after.'),
    ('How to handle a new lead', 2,
     E'_Not written yet._ An admin writes this in Help → Admin (category "Sales SOPs").\n\nWhat this SOP should cover: the first reply, what to put in the CRM, and who owns it.'),
    ('How to take a lead forward', 3,
     E'_Not written yet._ An admin writes this in Help → Admin (category "Sales SOPs").\n\nWhat this SOP should cover: from first meeting to proposal to signed, and when a lead is dead.')
  ) AS v(title, ord, content)
 WHERE NOT EXISTS (
   SELECT 1 FROM crm_help_articles a WHERE a.category = 'sops' AND a.title = v.title
 );
