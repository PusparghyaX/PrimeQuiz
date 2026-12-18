type NavigationGuard = () => Promise<boolean>;

let currentGuard: NavigationGuard | null = null;
let guardPromptInFlight: Promise<boolean> | null = null;

export function registerNavigationGuard(guard: NavigationGuard | null): () => void {
  currentGuard = guard;
  return () => {
    if (currentGuard === guard) {
      currentGuard = null;
    }
  };
}

export async function confirmNavigationIfGuarded(): Promise<boolean> {
  if (!currentGuard) return true;
  if (guardPromptInFlight) return guardPromptInFlight;
  guardPromptInFlight = Promise.resolve(currentGuard()).finally(() => {
    guardPromptInFlight = null;
  });
  return guardPromptInFlight;
}
