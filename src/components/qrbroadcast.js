import { TextInputStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { customId, modal } from '../ui/components.js';
import { truncate } from '../utils/format.js';
import { buildQrPreviewPayload } from '../services/qr-preview-image.js';
import {
  createQrBroadcast,
  deleteQrBroadcast,
  getQrBroadcast,
  qrBroadcastLayout,
  qrBroadcastSummary,
  testQrBroadcast,
  toggleQrBroadcast,
} from '../services/qr-broadcast-service.js';

function selectedPreset(ctx, id) {
  if (!id || id === 'none') throw new ValidationError('Pick a preset first.');
  return getQrBroadcast(ctx.guildId, id);
}

/** Buttons and modal for the QR Broadcast panel. No row id is ever typed. */
export default {
  id: 'qrbroadcast',
  access: 'restricted',
  async execute(ctx) {
    const [action, id] = ctx.args;

    if (action === 'open') return ctx.panel('qrbroadcast');

    if (action === 'select') {
      return ctx.panel('qrbroadcast', { selected: ctx.values?.[0] });
    }

    if (action === 'preview') {
      const saved = selectedPreset(ctx, id);
      const layout = qrBroadcastLayout(saved);
      return ctx.reply(
        buildQrPreviewPayload({
          url: saved.url,
          layout,
          title: `QR preview · ${truncate(saved.name, 80)}`,
          description: truncate(qrBroadcastSummary(saved), 3900),
          color: COLORS.brand,
          footer: 'AstroBot · QR broadcasts · preview only',
        }),
      );
    }

    if (action === 'new') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('qrbroadcast', 'new'),
            title: 'New QR broadcast preset',
            fields: [
              {
                id: 'name',
                label: 'Preset name',
                required: true,
                maxLength: 60,
                placeholder: 'VIP QR',
              },
              {
                id: 'url',
                label: 'Link to encode',
                required: true,
                maxLength: 300,
                placeholder: 'https://discord.gg/astrobot',
              },
              {
                type: 'select',
                id: 'mode',
                label: 'Broadcast style',
                value: 'top-right',
                options: [
                  { label: 'Top-Right QR', value: 'top-right', description: 'QR code in a serverbroadcastmessage' },
                  { label: 'Zone Banner', value: 'zone', description: 'Short text on a Custom Zone banner' },
                ],
              },
              {
                id: 'text',
                label: 'Promo or banner text (use | for lines)',
                required: false,
                maxLength: 160,
                placeholder: 'FREE VIP+ | CODE FREE',
                style: TextInputStyle.Paragraph,
              },
              {
                id: 'zone',
                label: 'Custom Zone title (Zone Banner only)',
                required: false,
                maxLength: 48,
                placeholder: 'Leave empty for Top-Right QR',
              },
            ],
          }),
        );
      }

      const mode = String(ctx.option('mode') ?? 'top-right').trim().toLowerCase();
      const text = String(ctx.option('text') ?? '').trim();
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      const zoneMode = mode === 'zone';
      const saved = await createQrBroadcast({
        guildId: ctx.guildId,
        connection,
        input: {
          name: ctx.option('name'),
          url: ctx.option('url'),
          hud_mode: zoneMode ? 'zone' : 'top-right',
          top_text: zoneMode ? text : null,
          side_text: zoneMode ? null : text,
          zone_name: zoneMode ? ctx.option('zone') : null,
        },
      });
      return ctx.panel('qrbroadcast', {
        selected: String(saved.id),
        notice: `Saved **${saved.name}**. Press **Test now** to check the game look.`,
      });
    }

    if (action === 'test') {
      const saved = selectedPreset(ctx, id);
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      const result = await testQrBroadcast({ guildId: ctx.guildId, connection, id: saved.id });
      return ctx.panel('qrbroadcast', {
        selected: String(saved.id),
        notice: `Test sent for **${saved.name}**. Console: \`${String(result.reply ?? '').slice(0, 120) || 'no reply'}\``,
      });
    }

    if (action === 'toggle') {
      const saved = selectedPreset(ctx, id);
      const updated = toggleQrBroadcast({ guildId: ctx.guildId, id: saved.id });
      return ctx.panel('qrbroadcast', {
        selected: String(updated.id),
        notice: updated.enabled ? `Resumed **${updated.name}**.` : `Paused **${updated.name}**.`,
      });
    }

    if (action === 'remove') {
      const saved = selectedPreset(ctx, id);
      deleteQrBroadcast({ guildId: ctx.guildId, id: saved.id });
      return ctx.panel('qrbroadcast', { notice: `Deleted **${saved.name}**.` });
    }

    return ctx.panel('qrbroadcast', { selected: id && id !== 'none' ? id : undefined });
  },
};
