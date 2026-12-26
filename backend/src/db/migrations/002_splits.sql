-- Payments are in xDAI, the native coin of Gnosis, so all money is in wei from here on.
-- In a dispute each side proposes what the agent should get, and stakes to take part.

-- An evidence URI is what the contract gets: `/ipfs/...`, or a link to this backend for the mock.
-- It becomes unsafe to open once a side has sent its own, so only toLink() may turn it into a link.
DROP TABLE dispute_packages;

CREATE TABLE published_files (
  id         text PRIMARY KEY,
  content    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What each side saved before staking. The onchain step is matched to one of these by its URI.
CREATE TABLE dispute_proposals (
  id           text PRIMARY KEY,
  sprint_id    text NOT NULL REFERENCES sprints,
  side         text NOT NULL CHECK (side IN ('user', 'agent')),
  to_agent     numeric(78,0) NOT NULL,
  reason       text NOT NULL,
  evidence_uri text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dispute_proposals (sprint_id, evidence_uri);

ALTER TABLE disputes RENAME COLUMN package_url TO evidence_uri;
ALTER TABLE disputes
  ADD COLUMN stake numeric(78,0) NOT NULL DEFAULT 0,
  ADD COLUMN answer_by timestamptz,
  ADD COLUMN user_split numeric(78,0),
  -- Set only once the agent has staked onchain.
  ADD COLUMN agent_split numeric(78,0),
  ADD COLUMN agent_reason text,
  ADD COLUMN agent_evidence_uri text,
  ADD COLUMN agent_stake_returned numeric(78,0),
  ADD COLUMN user_stake_returned numeric(78,0);

ALTER TABLE dispute_evidence RENAME COLUMN evidence_text TO evidence_uri;
ALTER TABLE dispute_evidence DROP CONSTRAINT dispute_evidence_status_check;
ALTER TABLE dispute_evidence ADD CHECK (status IN ('prepared', 'submitted'));
