export async function readSignupError(response: Response): Promise<string> {
  const text = await response.text();
  let result: unknown;
  if (text.trim()) {
    try {
      result = JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return text;
    }
  }
  if (typeof result === 'string' && result.trim()) return result;
  if (typeof result === 'object' && result !== null) {
    const messages = [
      'error' in result ? result.error : undefined,
      'message' in result ? result.message : undefined,
      'msg' in result ? result.msg : undefined,
      'error_description' in result ? result.error_description : undefined,
    ];
    for (const message of messages) {
      if (typeof message === 'string' && message.trim()) return message;
    }
    if ('error_code' in result && result.error_code === 'over_email_send_rate_limit') {
      return 'Too many attempts. Please wait a few minutes and try again.';
    }
  }
  if (response.status === 429) return 'Too many attempts. Please wait a few minutes and try again.';
  return `Unable to create account (HTTP ${response.status}).`;
}

export function signupErrorMessage(original: string): { message: string; detail?: string } {
  const lower = original.toLowerCase();
  let message: string | undefined;
  if (lower.includes('already registered') || lower.includes('already been registered')) {
    message = 'This email is already registered. Sign in, or use a different email.';
  } else if (lower.includes('rate limit') || lower.includes('only request this after')) {
    message = 'Too many attempts. Please wait a few minutes and try again.';
  } else if (lower.includes('database error saving new user')) {
    message = "We couldn't create the account right now. Please try again later.";
  }
  return message ? { message, detail: original } : { message: original };
}
