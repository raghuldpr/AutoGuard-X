export type Bindings = Cloudflare.Env & {
  APP_ENV?: string;
  APP_BASE_URL?: string;
  OAUTH_PROVIDER?: string;
  OAUTH_CLIENT_ID?: string;
  OAUTH_CLIENT_SECRET?: string;
  OAUTH_TEST_EMAIL_ALLOWLIST?: string;
  SESSION_SECRET?: string;
  ADMIN_EMAIL_ALLOWLIST?: string;
  DEMO_MODE?: string;
};

export type WorkerEnv = {
  Bindings: Bindings;
  Variables: { requestId: string };
};
