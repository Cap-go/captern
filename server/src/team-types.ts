export interface Member {
  name: string;
  key: string;
}
export interface Step {
  target: number;
  mode: "notification" | "alarm" | "call";
  delay: number;
}
export interface Policy {
  name: string;
  token: string;
  weekly: boolean;
  responseSeconds?: number;
  agentUrl?: string;
  stopOnFix?: boolean;
  steps: Step[];
}
export interface Config {
  members: Member[];
  policies: Policy[];
  slack: string;
}
