import { randomUUID } from 'node:crypto';
import { isTest } from '../config/env';
import { logger } from './logger';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** The main link in the message, if any. Shown as a button in the development outbox. */
  link?: string;
}

export interface StoredMail extends MailMessage {
  id: string;
  sentAt: Date;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Development and test mailer: nothing leaves the machine. Messages are kept
 * in memory (newest first) and can be read on the development outbox page.
 * A real SMTP mailer replaces this at deployment (Step 28).
 */
class OutboxMailer implements Mailer {
  private readonly messages: StoredMail[] = [];
  private static readonly LIMIT = 100;

  async send(message: MailMessage): Promise<void> {
    this.messages.unshift({ ...message, id: randomUUID(), sentAt: new Date() });
    this.messages.length = Math.min(this.messages.length, OutboxMailer.LIMIT);
    if (!isTest) {
      logger.info({ to: message.to, link: message.link }, `[mail] ${message.subject}`);
    }
  }

  list(): readonly StoredMail[] {
    return this.messages;
  }

  clear(): void {
    this.messages.length = 0;
  }
}

export const outbox = new OutboxMailer();
export const mailer: Mailer = outbox;
