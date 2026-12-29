export const REQUEST_TIMEOUT_MS = 60000;

export async function fetchWithTimeout(url, options, label) {
  try {
    return await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === "TimeoutError") {
      throw new Error(
        `${label} request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`
      );
    }
    throw new Error(`${label} request failed: ${error.message}`);
  }
}

export async function parseApiResponse(response, label) {
  let raw;
  try {
    raw = await response.text();
  } catch (error) {
    throw new Error(`${label} response could not be read: ${error.message}`);
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }

  if (!response.ok) {
    const detail = data?.error?.message ?? raw.slice(0, 200);
    throw new Error(`${label} API error ${response.status}: ${detail}`);
  }
  if (data === null) {
    throw new Error(`${label} API returned invalid JSON.`);
  }
  return data;
}
