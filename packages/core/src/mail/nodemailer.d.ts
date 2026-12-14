// The part of nodemailer's API this package uses (it ships no types of its own).
declare module "nodemailer" {
  interface Transport {
    sendMail(message: {
      from: string;
      to: string;
      subject: string;
      text: string;
    }): Promise<unknown>;
  }
  export function createTransport(options: Record<string, unknown>): Transport;
}
