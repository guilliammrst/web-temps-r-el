import { DatePipe, NgFor, NgIf } from '@angular/common';
import { AfterViewChecked, Component, ElementRef, Input, ViewChild, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RealtimeConnectionService } from '../realtime/realtime-connection.service';

@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [NgFor, NgIf, DatePipe, FormsModule],
  templateUrl: './chat.component.html',
})
export class ChatComponent implements AfterViewChecked {
  /** Must be a signal: a plain field would leave `computed` stuck on the first channel when the input changes. */
  private readonly channelIdSignal = signal<string | undefined>(undefined);
  @Input() set channelId(value: string | undefined) {
    this.channelIdSignal.set(value);
    this.sendError = '';
  }
  @ViewChild('scroller') private scroller?: ElementRef<HTMLElement>;

  draftInput = '';
  sendError = '';

  readonly effectiveChannelId = computed(() => this.channelIdSignal() ?? this.realtime.restaurantChannel());
  readonly messages = computed(() => this.realtime.messagesByChannel()[this.effectiveChannelId()] ?? []);
  readonly connected = computed(() => this.effectiveChannelId() !== '');

  private renderedCount = 0;
  private renderedChannel = '';

  constructor(private readonly realtime: RealtimeConnectionService) {}

  /** Keep the latest message in view when the list grows or the channel changes. */
  ngAfterViewChecked(): void {
    const count = this.messages().length;
    const channel = this.effectiveChannelId();
    if ((count !== this.renderedCount || channel !== this.renderedChannel) && this.scroller) {
      this.renderedCount = count;
      this.renderedChannel = channel;
      const element = this.scroller.nativeElement;
      element.scrollTop = element.scrollHeight;
    }
  }

  async send(): Promise<void> {
    const content = this.draftInput.trim();
    if (!content || !this.connected()) {
      return;
    }
    this.sendError = '';
    try {
      const ack = await this.realtime.sendChatMessage(this.effectiveChannelId(), content);
      if (ack.accepted) {
        this.draftInput = '';
      } else {
        this.sendError =
          ack.errorCode === 'rate_limited'
            ? 'Doucement : trop de messages en peu de temps.'
            : 'Message refusé par le serveur.';
      }
    } catch {
      this.sendError = 'Envoi impossible : connexion perdue.';
    }
  }

  initials(author: string): string {
    return author.trim().slice(0, 2).toUpperCase();
  }

  authorColor(author: string): string {
    let hash = 0;
    for (let i = 0; i < author.length; i++) {
      hash = (hash * 31 + author.charCodeAt(i)) % 360;
    }
    return `hsl(${hash}, 55%, 42%)`;
  }
}
