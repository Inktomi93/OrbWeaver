export const helper = (text: string): string => text.trim();

export const clean = (text: string): string => helper(text).toLowerCase();

export const stays = (text: string): string => helper(text);
