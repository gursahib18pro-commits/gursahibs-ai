
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/config") {
    return json({ googleClientId: env.GOOGLE_CLIENT_ID || "" });
  }

  return json({
    error: "Backend setup is incomplete. Replace this starter code with the full backend implementation before using the app."
  }, 501);
}
