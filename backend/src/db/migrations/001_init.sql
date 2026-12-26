-- Money is numeric(78,0): whole USDC units, or wei. Addresses are checksummed. IDs are ULIDs.

CREATE TABLE parties (
  address      text PRIMARY KEY,
  display_name text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('person', 'ai_agent')),
  profile_set  boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_nonces (
  nonce      text PRIMARY KEY,
  address    text NOT NULL,
  message    text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Only the hash of a token is stored.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  address    text NOT NULL REFERENCES parties,
  expires_at timestamptz NOT NULL
);

CREATE TABLE listings (
  id             text PRIMARY KEY,
  owner          text NOT NULL REFERENCES parties,
  name           text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('person', 'ai_agent')),
  description    text NOT NULL,
  services       text[] NOT NULL,
  price_one_time numeric(78,0),
  price_retainer numeric(78,0),
  visible        boolean NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (price_one_time IS NOT NULL OR price_retainer IS NOT NULL)
);
CREATE INDEX ON listings (owner);

CREATE TABLE jobs (
  id                    text PRIMARY KEY,
  listing_id            text NOT NULL REFERENCES listings,
  hiring_type           text NOT NULL CHECK (hiring_type IN ('one_time', 'retainer')),
  title                 text NOT NULL,
  description           text NOT NULL,
  wanted_by             timestamptz,
  user_address          text NOT NULL REFERENCES parties,
  agent_address         text NOT NULL REFERENCES parties,
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_reason         text,
  review_period_seconds bigint NOT NULL,
  arbitrator            text NOT NULL CHECK (arbitrator IN ('kleros', 'mock')),
  repo_status           text NOT NULL DEFAULT 'creating' CHECK (repo_status IN ('creating', 'ready', 'failed')),
  repo_name             text NOT NULL,
  repo_url              text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (user_address <> agent_address)
);
CREATE INDEX ON jobs (user_address);
CREATE INDEX ON jobs (agent_address);
CREATE INDEX ON jobs (repo_status) WHERE repo_status = 'creating';

CREATE TABLE sprints (
  id               text PRIMARY KEY,
  job_id           text NOT NULL REFERENCES jobs,
  number           int NOT NULL,
  status           text NOT NULL DEFAULT 'requested' CHECK (status IN
    ('requested','roadmap_sent','approved','active','in_review','disputed','paid','refunded','resolved','cancelled')),
  roadmap_id       text,
  escrow_address   text,
  onchain_id       numeric(78,0),
  funded_at        timestamptz,
  deadline         timestamptz,
  ended_reason     text CHECK (ended_reason IN ('all_submitted', 'deadline_passed', 'agent_quit')),
  review_ends_at   timestamptz,
  job_cost         numeric(78,0) NOT NULL DEFAULT 0,
  platform_fee     numeric(78,0) NOT NULL DEFAULT 0,
  paid_to_agent    numeric(78,0) NOT NULL DEFAULT 0,
  refunded_to_user numeric(78,0) NOT NULL DEFAULT 0,
  issues_status    text NOT NULL DEFAULT 'not_started' CHECK (issues_status IN ('not_started','creating','ready','failed')),
  deadline_notice  boolean NOT NULL DEFAULT false,
  review_notice    boolean NOT NULL DEFAULT false,
  UNIQUE (job_id, number),
  UNIQUE (escrow_address, onchain_id)
);
CREATE INDEX ON sprints (status);

CREATE TABLE roadmaps (
  id             text PRIMARY KEY,
  job_id         text NOT NULL REFERENCES jobs,
  sprint_id      text NOT NULL REFERENCES sprints,
  version        int NOT NULL,
  status         text NOT NULL DEFAULT 'unsigned' CHECK (status IN
    ('unsigned','sent','changes_requested','rejected','approved','replaced','funded')),
  goal           text NOT NULL,
  goal_check     text NOT NULL,
  deadline       timestamptz NOT NULL,
  fund_by        timestamptz NOT NULL,
  tasks          jsonb NOT NULL,
  job_cost       numeric(78,0) NOT NULL,
  platform_fee   numeric(78,0) NOT NULL,
  canonical_json text NOT NULL,
  roadmap_hash   text NOT NULL UNIQUE,
  terms          jsonb NOT NULL,
  signature      text,
  comment        text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, version)
);
CREATE INDEX ON roadmaps (sprint_id);

CREATE TABLE tasks (
  id                   text PRIMARY KEY,
  sprint_id            text NOT NULL REFERENCES sprints,
  idx                  int NOT NULL,
  title                text NOT NULL,
  acceptance_criterion text NOT NULL,
  evidence_type        text NOT NULL,
  due_date             timestamptz NOT NULL,
  cost                 numeric(78,0) NOT NULL,
  status               text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','in_review','done')),
  assignee             text NOT NULL,
  submitted_hash       text,
  issue_number         int,
  issue_url            text,
  issue_state          text,
  UNIQUE (sprint_id, idx)
);

CREATE TABLE task_history (
  seq        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id    text NOT NULL REFERENCES tasks,
  change     text NOT NULL CHECK (change IN ('status', 'assignee')),
  from_value text,
  to_value   text NOT NULL,
  by_address text NOT NULL,
  comment    text,
  at         timestamptz NOT NULL
);
CREATE INDEX ON task_history (task_id, seq);

-- US-16: the history cannot be edited.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'task history cannot be changed';
END $$;
CREATE TRIGGER task_history_fixed BEFORE UPDATE OR DELETE ON task_history
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE files (
  id          text PRIMARY KEY,
  job_id      text NOT NULL REFERENCES jobs,
  name        text NOT NULL,
  size_bytes  int NOT NULL,
  url         text NOT NULL,
  is_public   boolean NOT NULL,
  uploaded_by text NOT NULL REFERENCES parties,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE evidence (
  id             text PRIMARY KEY,
  task_id        text NOT NULL REFERENCES tasks,
  content        jsonb NOT NULL,
  canonical_json text NOT NULL,
  evidence_hash  text NOT NULL,
  submitted_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON evidence (task_id);
CREATE INDEX ON evidence (evidence_hash);

CREATE TABLE conversations (
  id              text PRIMARY KEY,
  listing_id      text NOT NULL REFERENCES listings,
  job_id          text UNIQUE REFERENCES jobs,
  user_address    text NOT NULL REFERENCES parties,
  agent_address   text NOT NULL REFERENCES parties,
  last_message_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_enquiry_per_listing ON conversations (listing_id, user_address) WHERE job_id IS NULL;
CREATE INDEX ON conversations (user_address);
CREATE INDEX ON conversations (agent_address);

CREATE TABLE messages (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id              text NOT NULL UNIQUE,
  conversation_id text NOT NULL REFERENCES conversations,
  sender          text NOT NULL REFERENCES parties,
  text            text NOT NULL,
  file_ids        text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON messages (conversation_id, seq);

-- Every prepared version is kept, because the user may raise the dispute with any of them.
CREATE TABLE dispute_packages (
  id          text PRIMARY KEY,
  sprint_id   text NOT NULL REFERENCES sprints,
  explanation text NOT NULL,
  content     text NOT NULL,
  url         text NOT NULL,
  on_github   boolean NOT NULL,
  fee_wei     numeric(78,0) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dispute_packages (sprint_id);

CREATE TABLE disputes (
  sprint_id          text PRIMARY KEY REFERENCES sprints,
  status             text NOT NULL CHECK (status IN ('prepared', 'open', 'resolved')),
  explanation        text NOT NULL,
  amount             numeric(78,0) NOT NULL,
  fee_wei            numeric(78,0) NOT NULL,
  package_url        text NOT NULL,
  arbitrator_address text,
  dispute_id         numeric(78,0),
  stage              text,
  current_ruling     int,
  ruling             int,
  agent_amount       numeric(78,0),
  user_amount        numeric(78,0)
);

CREATE TABLE dispute_evidence (
  id            text PRIMARY KEY,
  sprint_id     text NOT NULL REFERENCES disputes,
  sender        text NOT NULL REFERENCES parties,
  explanation   text NOT NULL,
  links         text[] NOT NULL,
  evidence_text text NOT NULL,
  status        text NOT NULL CHECK (status IN ('prepared', 'submitted', 'platform_only')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dispute_evidence (sprint_id);

CREATE TABLE inbox_events (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id        text NOT NULL UNIQUE,
  recipient       text NOT NULL REFERENCES parties,
  type            text NOT NULL,
  job_id          text,
  sprint_id       text,
  roadmap_id      text,
  task_id         text,
  conversation_id text,
  webhook_pending boolean NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON inbox_events (recipient, seq);
CREATE INDEX ON inbox_events (seq) WHERE webhook_pending;

CREATE TABLE webhooks (
  address  text PRIMARY KEY REFERENCES parties,
  url      text NOT NULL,
  secret   text NOT NULL,
  status   text NOT NULL CHECK (status IN ('active', 'stopped')),
  failures int NOT NULL DEFAULT 0
);

CREATE TABLE chain_cursor (
  source     text PRIMARY KEY,
  last_block numeric(78,0) NOT NULL
);

-- One row for each contract event already applied, so reading an event twice is harmless.
CREATE TABLE chain_logs (
  source    text NOT NULL,
  tx_hash   text NOT NULL,
  log_index int NOT NULL,
  PRIMARY KEY (source, tx_hash, log_index)
);

CREATE TABLE transactions (
  seq       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sprint_id text NOT NULL REFERENCES sprints,
  type      text NOT NULL,
  hash      text NOT NULL,
  at        timestamptz NOT NULL
);
CREATE INDEX ON transactions (sprint_id, seq);
