import { EmbedBuilder } from 'discord.js';
import { COLORS, DISCORD_LIMITS } from '../config/constants.js';
import { brandFooter, getBrandColor, getBrandFooterIconUrl } from '../config/branding.js';
import { truncate } from '../utils/format.js';
import { applyIcons, currentGuildId } from './icons.js';
import { encodeFooterNote } from './embed-markers.js';
import { embedCharacterCount } from './limits.js';

/** Single source of truth for embed styling across panes, feeds and alerts. */

// Installed by the client on ready: channel name -> channel id. Kept as a
// callback so embeds stay usable before login and in tests.
let channelLookup = null;

export function setEmbedChannelLookup(lookup) {
  channelLookup = typeof lookup === 'function' ? lookup : null;
}

// Marks a slash command, unless it is already inside code, part of a URL or
// wrapped in a Discord mention.
const COMMAND_PATTERN = /(?<![`\w/<>:])\/([a-z][a-z0-9-]{1,31})(?![\w/])/g;
// Matches #channel-name, including emoji and separator characters. Only names
// that exist in the guild are replaced, so #1 and hex colours stay untouched.
const CHANNEL_PATTERN = /(?<![\w<`#])(#[\p{L}\p{N}\p{Extended_Pictographic}\uFE0F・｜_-]{1,80})/gu;

function mapOutsideInlineCode(text, transform) {
  return String(text ?? '')
    .split(/(`[^`]*`)/g)
    .map((part, index) => (index % 2 === 1 ? part : transform(part)))
    .join('');
}

/**
 * Normalises user-facing embed text: slash commands become inline code (the
 * grey boxes Discord uses for commands) and known #channel-name references
 * become clickable channel mentions.
 */
export function formatEmbedText(text) {
  if (text == null) return text;
  // A broken or unavailable channel cache must never stop an embed being sent.
  let channels = null;
  try {
    // Pass the active guild so a duplicate channel name never links to another
    // server's channel. Unknown names stay as typed instead of becoming #unknown.
    channels = channelLookup?.({ guildId: currentGuildId() }) ?? null;
  } catch {
    channels = null;
  }

  return mapOutsideInlineCode(text, (chunk) => {
    // Embed text uses the uploaded SVG icons too. Known emoji become icons;
    // when an upload is missing, the emoji is removed instead of falling back
    // to unicode. Unknown emoji stay as-is.
    let output = applyIcons(chunk).replace(COMMAND_PATTERN, '`/$1`');
    if (channels?.size) {
      output = output.replace(CHANNEL_PATTERN, (match, name) => {
        const id = channels.get(name.slice(1).toLowerCase());
        return id ? `<#${id}>` : match;
      });
    }
    return output;
  });
}

/**
 * Adds fields in order and keeps the whole embed inside Discord's 6000
 * character budget. The longest values are shortened evenly, so every field
 * keeps its name; a field is dropped only when its name alone cannot fit.
 */
function addBudgetedFields(embed, fields, fixedChars) {
  const budget = Math.max(0, DISCORD_LIMITS.embedTotalMax - fixedChars);
  let prepared = fields.slice(0, DISCORD_LIMITS.embedFieldsMax).map((field) => ({
    name: truncate(formatEmbedText(field.name), DISCORD_LIMITS.embedTitleMax),
    value: truncate(formatEmbedText(field.value ?? '—'), DISCORD_LIMITS.embedFieldValueMax),
    inline: field.inline ?? false,
  }));

  const total = () => prepared.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  const nameTotal = (list) => list.reduce((sum, field) => sum + field.name.length, 0);

  // Drop trailing fields while the names alone leave no room for a value.
  while (prepared.length > 0 && nameTotal(prepared) + prepared.length > budget) prepared.pop();

  // Shorten the longest values until the message fits, one cut at a time.
  let used = total();
  while (used > budget && prepared.length > 0) {
    let longest = 0;
    for (let index = 1; index < prepared.length; index += 1) {
      if (prepared[index].value.length > prepared[longest].value.length) longest = index;
    }
    const value = prepared[longest].value;
    if (value.length <= 1) break;
    const cut = Math.min(value.length - 1, used - budget);
    prepared[longest].value = truncate(value, value.length - cut);
    used -= cut;
  }

  // A set of very long names can still overflow; drop from the end until it fits.
  while (prepared.length > 0 && total() > budget) prepared.pop();

  if (prepared.length > 0) embed.addFields(prepared);
}

export function buildEmbed({ title = null, description = null, color = COLORS.brand, fields = [], footer = null, rawFooter = null, thumbnail = null, image = null, author = null } = {}) {
  const embed = new EmbedBuilder();
  const resolvedColor = color === COLORS.brand ? getBrandColor() : color;
  const embedTitle = title ? truncate(formatEmbedText(title), DISCORD_LIMITS.embedTitleMax) : null;
  const embedDescription = description ? truncate(formatEmbedText(description), DISCORD_LIMITS.embedDescriptionMax) : null;
  if (embedTitle) embed.setTitle(embedTitle);
  if (embedDescription) embed.setDescription(embedDescription);
  if (resolvedColor !== null) embed.setColor(resolvedColor);

  // Every footer carries the copyright only, and the icon is the configured
  // logo (or the bot avatar, which is set once the client is ready). A panel
  // name does not belong there: a footer note is kept as invisible characters,
  // so the bot can still find its own posts. `rawFooter` is for text the owner
  // typed, such as the rules footer.
  const hiddenNote = footer && footer !== false && !rawFooter ? encodeFooterNote(formatEmbedText(footer)) : '';
  const copyright = brandFooter();
  const footerText = rawFooter
    ? truncate(formatEmbedText(rawFooter), DISCORD_LIMITS.embedFooterMax)
    : footer === false
      ? null
      : `${truncate(copyright, DISCORD_LIMITS.embedFooterMax - hiddenNote.length)}${hiddenNote}`;

  const fixedChars = embedCharacterCount({
    title: embedTitle,
    description: embedDescription,
    footer: { text: footerText },
    author,
  });
  if (fields.length > 0) addBudgetedFields(embed, fields, fixedChars);
  const iconURL = getBrandFooterIconUrl();
  if (footerText) {
    embed.setFooter(
      iconURL
        ? { text: truncate(footerText, DISCORD_LIMITS.embedFooterMax), iconURL }
        : { text: truncate(footerText, DISCORD_LIMITS.embedFooterMax) },
    );
  }

  // The footer is the one place the brand logo belongs. Some older panels pass
  // the same logo as a thumbnail or author icon; that showed two or three
  // logos on one embed, so suppress the duplicate and keep the footer mark.
  const sameBrand = (url) => Boolean(iconURL && url && String(url).split('?')[0] === String(iconURL).split('?')[0]);
  if (thumbnail && !sameBrand(thumbnail)) embed.setThumbnail(thumbnail);
  if (image && !sameBrand(image)) embed.setImage(image);
  if (author) {
    const nextAuthor = { ...author };
    if (sameBrand(nextAuthor.iconURL)) delete nextAuthor.iconURL;
    embed.setAuthor(nextAuthor);
  }
  // No timestamp: the footer stays one short copyright line.
  return embed;
}

export function successEmbed(description, options = {}) {
  return buildEmbed({ description, color: COLORS.success, ...options });
}

export function errorEmbed(description, options = {}) {
  return buildEmbed({ description, color: COLORS.danger, ...options });
}

export function warningEmbed(description, options = {}) {
  return buildEmbed({ description, color: COLORS.warning, ...options });
}

export function infoEmbed(description, options = {}) {
  return buildEmbed({ description, color: COLORS.info, ...options });
}

/** Standard panel shell: title, description and an optional footnote. */
export function panelEmbed({ title, description, fields = [], color = COLORS.brand, footer = null, ...rest }) {
  return buildEmbed({ title, description, fields, color, footer, ...rest });
}

export function statFields(entries, inline = true) {
  return entries.map(([name, value]) => ({ name, value: String(value), inline }));
}
