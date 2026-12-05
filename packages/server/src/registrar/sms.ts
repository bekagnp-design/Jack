// SMS provider interface. The dev provider prints the code to the console (and the API returns
// it as `devCode` in dev mode). A real provider (Twilio, Vonage, a Georgian SMS gateway, ...) is
// one class implementing `send`; credentials come from env, never from the repo.

export interface SmsProvider {
  readonly name: string;
  /** true only for the console provider: lets dev mode return the code in the API response */
  readonly isDev: boolean;
  send(phoneE164: string, text: string): Promise<void>;
}

export function maskPhone(phone: string): string {
  return phone.length <= 7 ? '***' : `${phone.slice(0, 4)}***${phone.slice(-3)}`;
}

export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';
  readonly isDev = true;
  constructor(private readonly print: (line: string) => void = (l) => console.log(l)) {}
  async send(phoneE164: string, text: string): Promise<void> {
    // DEV ONLY. The full number is masked even here: logs are not a place for phone numbers.
    this.print(`[DEV SMS -> ${maskPhone(phoneE164)}] ${text}`);
  }
}

/** Collects messages in memory (tests). */
export class MemorySmsProvider implements SmsProvider {
  readonly name = 'memory';
  readonly isDev: boolean;
  readonly sent: { phone: string; text: string }[] = [];
  constructor(isDev = false) {
    this.isDev = isDev;
  }
  async send(phoneE164: string, text: string): Promise<void> {
    this.sent.push({ phone: phoneE164, text });
  }
}

export function otpMessage(code: string): string {
  return `Scroll to Earn: თქვენი კოდია ${code} / your code is ${code}. არავის გაუზიაროთ / never share it.`;
}
