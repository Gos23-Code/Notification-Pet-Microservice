import { NotificationType } from '../enums/NotificationType';
import { OriginApp } from '../enums/OriginApp';

export class Notification {
  constructor(
    public readonly id: string,
    public userId: string,
    public title: string,
    public message: string,
    public type: NotificationType,
    public read: boolean,
    public sendAt: Date,
    public readonly createdAt?: Date,
    public updatedAt?: Date,
    public originApp?: OriginApp | null
  ) {}

  static create(props: {
    userId: string;
    title: string;
    message: string;
    type: NotificationType;
    sendAt: Date;
    originApp?: OriginApp | null;
  }): Notification {
    return new Notification(
      crypto.randomUUID(),
      props.userId,
      props.title,
      props.message,
      props.type,
      false,
      props.sendAt,
      undefined,
      undefined,
      props.originApp ?? null
    );
  }

  markAsRead(): void {
    this.read = true;
    this.updatedAt = new Date();
  }
}