export const dep = (): number => 1;

export const other = 2;

export const moved = (): number => dep() + 1;
