export type InvitationEmailDelivery = "not_requested" | "not_configured" | "sent" | "failed";

export interface InvitationEmailEnvironment {
  EMAIL_PROVIDER?: string;
  EMAIL_API_URL?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface InvitationEmailRequest {
  to?: string;
  inviteUrl: string;
  workspaceName: string;
  role: "editor" | "viewer";
  expiresAt: number;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<{ ok: boolean }>;

function safeEndpoint(value: string): string | null {
  try {
    const endpoint = new URL(value);
    const host = endpoint.hostname.toLowerCase();
    const ipLiteral = host.startsWith("[") || host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
    const privateIpv4 = /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
    if (
      endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      ipLiteral || host === "0.0.0.0" || privateIpv4.test(host)
    ) {
      return null;
    }
    return endpoint.toString();
  } catch {
    return null;
  }
}

export function isInvitationEmailConfigured(env: InvitationEmailEnvironment): boolean {
  return Boolean(
    env.EMAIL_PROVIDER?.trim()
    && env.EMAIL_API_KEY?.trim()
    && env.EMAIL_FROM?.trim()
    && env.EMAIL_API_URL?.trim()
    && safeEndpoint(env.EMAIL_API_URL) !== null,
  );
}

export async function deliverInvitationEmail(
  env: InvitationEmailEnvironment,
  request: InvitationEmailRequest,
  fetcher: FetchLike = fetch,
): Promise<InvitationEmailDelivery> {
  if (!request.to) return "not_requested";
  if (!isInvitationEmailConfigured(env)) return "not_configured";
  const endpoint = safeEndpoint(env.EMAIL_API_URL!);
  if (!endpoint) return "not_configured";
  const expiry = new Date(request.expiresAt * 1_000).toISOString();
  const response = await fetcher(endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${env.EMAIL_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: request.to,
      subject: `You're invited to ${request.workspaceName}`,
      text: `You have been invited as a ${request.role}. This link expires ${expiry}: ${request.inviteUrl}`,
      html: `<p>You have been invited as a <strong>${request.role}</strong>.</p><p><a href="${request.inviteUrl}">Open invitation</a></p><p>This link expires ${expiry}.</p>`,
    }),
  }).catch(() => null);
  return response?.ok ? "sent" : "failed";
}
