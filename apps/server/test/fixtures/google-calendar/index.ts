// Respostas reais do Google, reduzidas ao que o servidor lê.
export const EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events.owned";
export const TASKS_SCOPE = "https://www.googleapis.com/auth/tasks";

export const token = {
  access_token: "ya29.access-1",
  expires_in: 3599,
  refresh_token: "1//refresh-1",
  // O Google expande "email" para a URL do userinfo.email.
  scope: `openid https://www.googleapis.com/auth/userinfo.email ${EVENTS_SCOPE}`,
  token_type: "Bearer",
  id_token: "eyJhbGciOiJSUzI1NiJ9.e30.sig",
};

export const tokenWithoutCalendar = {
  ...token,
  scope: "openid https://www.googleapis.com/auth/userinfo.email",
};

export const refreshed = {
  access_token: "ya29.access-2",
  expires_in: 3599,
  scope: token.scope,
  token_type: "Bearer",
};

export const invalidGrant = {
  error: "invalid_grant",
  error_description: "Token has been expired or revoked.",
};

export const userinfo = { sub: "1098765", email: "pessoa@gmail.com", email_verified: true };

export const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export const event = {
  kind: "calendar#event",
  status: "confirmed",
  htmlLink: "https://www.google.com/calendar/event?eid=abc123",
  hangoutLink: "https://meet.google.com/abc-defg-hij",
};

export const eventExists = {
  error: { code: 409, message: "The requested identifier already exists." },
};

export const rateLimited = {
  error: { code: 429, message: "Rate Limit Exceeded", errors: [{ reason: "rateLimitExceeded" }] },
};

// `events.list` com singleEvents=true: série já aberta em ocorrências (recurringEventId).
export const listPage1 = {
  kind: "calendar#events",
  nextPageToken: "page-2",
  items: [
    {
      id: "ev1",
      status: "confirmed",
      htmlLink: "https://www.google.com/calendar/event?eid=ev1",
      summary: "Dentista",
      start: { dateTime: "2026-11-16T10:00:00-03:00", timeZone: "America/Sao_Paulo" },
      end: { dateTime: "2026-11-16T11:00:00-03:00", timeZone: "America/Sao_Paulo" },
      hangoutLink: "https://meet.google.com/abc-defg-hij",
    },
    {
      id: "ev2",
      status: "confirmed",
      htmlLink: "https://www.google.com/calendar/event?eid=ev2",
      summary: "Feriado",
      start: { date: "2026-11-20" },
      end: { date: "2026-11-21" },
    },
  ],
};

export const listPage2 = {
  kind: "calendar#events",
  items: [
    {
      id: "daily_20261117T120000Z",
      recurringEventId: "daily",
      status: "confirmed",
      htmlLink: "https://www.google.com/calendar/event?eid=daily1",
      summary: "Standup",
      start: { dateTime: "2026-11-17T12:00:00Z" },
      end: { dateTime: "2026-11-17T12:15:00Z" },
    },
    {
      id: "mewki1",
      status: "confirmed",
      htmlLink: "https://www.google.com/calendar/event?eid=mewki1",
      summary: "Criada pela Mewki",
      start: { dateTime: "2026-11-18T15:00:00-03:00" },
      end: { dateTime: "2026-11-18T15:30:00-03:00" },
      extendedProperties: { private: { mewkiTaskId: "task01" } },
    },
  ],
};

export const existing = {
  id: "ev1",
  status: "confirmed",
  htmlLink: "https://www.google.com/calendar/event?eid=ev1",
  summary: "Dentista",
  start: { dateTime: "2026-11-16T10:00:00-03:00" },
  end: { dateTime: "2026-11-16T11:00:00-03:00" },
  hangoutLink: "https://meet.google.com/abc-defg-hij",
  extendedProperties: { private: { other: "app" } },
};

// `events.list` top level: the calendar's reminders, which `useDefault` events take.
export const defaultReminders = [
  { method: "email", minutes: 60 },
  { method: "popup", minutes: 10 },
];

// An event's own `reminders`: the earliest popup is 30 min; e-mail only; none at all.
export const remindersOverride = {
  useDefault: false,
  overrides: [
    { method: "popup", minutes: 5 },
    { method: "popup", minutes: 30 },
    { method: "email", minutes: 1440 },
  ],
};
export const remindersEmail = { useDefault: false, overrides: [{ method: "email", minutes: 120 }] };
export const remindersNone = { useDefault: false };

export const TASKS = "https://tasks.googleapis.com/tasks/v1";

export const tasklists = {
  kind: "tasks#taskLists",
  items: [{ kind: "tasks#taskList", id: "MDk4NzY1", title: "Minhas tarefas" }],
};

// `due` keeps only the day: Google always answers it at UTC midnight.
export const gtask = {
  kind: "tasks#task",
  id: "dGFzay0x",
  title: "Comprar pão",
  status: "needsAction",
  webViewLink: "https://tasks.google.com/task/dGFzay0x",
};

// `events.watch`: the channel, `expiration` as Google sends an int64 (a string).
export const WATCH = `${EVENTS}/watch`;
export const STOP = "https://www.googleapis.com/calendar/v3/channels/stop";
export const channel = (id: string, expiration: number) => ({
  kind: "api#channel",
  id,
  resourceId: "ret08u3rv24htgh289g",
  resourceUri: `${EVENTS}?alt=json`,
  expiration: String(expiration),
});
