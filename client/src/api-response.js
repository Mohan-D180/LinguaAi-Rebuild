export async function readApiResponse(response) {
  const body = await response.text();
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      throw new Error(`The API returned invalid JSON (HTTP ${response.status}). Check the Vercel function logs.`);
    }
    if (response.status === 404) {
      throw new Error('The API route was not found. In Vercel, set Root Directory to the repository root and redeploy so the api/ function is included.');
    }
    throw new Error(`The API returned a non-JSON response (HTTP ${response.status}). Check Vercel function logs and confirm DATABASE_URL and JWT_SECRET are set.`);
  }
}
