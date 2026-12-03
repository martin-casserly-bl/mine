export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json() as { error: string };
    throw new RequestError(response.status, result.error);
  }
  return response.json() as Promise<T>;
}
