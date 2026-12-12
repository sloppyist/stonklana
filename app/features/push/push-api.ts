export class PushRegistrationError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message)
    this.name = 'PushRegistrationError'
  }
}

async function postToken(
  baseUrl: string,
  path: '/v1/push/subscribe' | '/v1/push/unsubscribe',
  token: string,
  fetchImpl: typeof fetch,
  watchlist?: string[],
  credential?: string,
): Promise<void> {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ token, watchlist, credential }),
    })
  } catch (error) {
    throw new PushRegistrationError(
      `Could not reach the recap service: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!response.ok) throw new PushRegistrationError(`The recap service answered ${response.status}`, response.status)
}

export function subscribePushToken(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  watchlist?: string[],
  credential?: string,
) {
  return postToken(baseUrl, '/v1/push/subscribe', token, fetchImpl, watchlist, credential)
}

export function unsubscribePushToken(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  credential?: string,
) {
  return postToken(baseUrl, '/v1/push/unsubscribe', token, fetchImpl, undefined, credential)
}
