export enum AppType {
  Daw = 'daw',
  Editor = 'editor',
  Manager = 'manager',
  Player = 'player',
  Recorder = 'recorder',
  Tool = 'tool',
  Validator = 'validator',
}

export interface AppTypeOption {
  description: string;
  value: AppType;
  name: string;
}

export const appTypes: AppTypeOption[] = [
  {
    description: 'Digital Audio Workstation software for recording, editing, and producing audio.',
    value: AppType.Daw,
    name: 'DAW',
  },
  {
    description: 'Audio editing software for manipulating and processing audio files.',
    value: AppType.Editor,
    name: 'Editor',
  },
  {
    description: 'Package manager or installer for audio plugins and related software.',
    value: AppType.Manager,
    name: 'Manager',
  },
  {
    description: 'Audio player software for playing back audio files and media.',
    value: AppType.Player,
    name: 'Player',
  },
  {
    description: 'Audio recording software for capturing audio input from various sources.',
    value: AppType.Recorder,
    name: 'Recorder',
  },
  {
    description: 'Command-line or utility tool for audio processing, analysis, or other audio-related functions.',
    value: AppType.Tool,
    name: 'Tool',
  },
  {
    description: 'Software for validating, testing, or analyzing audio plugins and files.',
    value: AppType.Validator,
    name: 'Validator',
  },
];
