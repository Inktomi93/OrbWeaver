export interface SessionsService {
  readonly create: (input: string) => Promise<number>;
}
