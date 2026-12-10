import React from 'react';
import { NextStep as Step } from '../data/nextStep';
import { harnessName, SESSION } from '../words';
import { Button } from './Controls';
import { HintIcon } from './Icons';
import { Notice } from './Notice';

// Component for onboarding logic. Displays the next step as a hint, with the button that performs it

export const NextStep: React.FC<{
  step: Step;
  onAddAgent?: () => void;
  // Opens where the agent signs in: Machines for a plan, Keys for a key.
  onSignIn?: (agentId: string) => void;
  onNewSession?: (agentId?: string) => void;
}> = ({ step, onAddAgent, onSignIn, onNewSession }) => {
  let text: string;
  let label: string;
  let act: (() => void) | undefined;
  switch (step.kind) {
    case 'add-agent':
      text = `Add your first agent to start a ${SESSION}.`;
      label = 'Add agent';
      act = onAddAgent;
      break;
    case 'sign-in': {
      const plan = step.agent.access === 'subscription';
      text = plan
        ? `Sign in to ${harnessName(step.agent.harness)} on the machine that runs the turn, then start a ${SESSION}.`
        : `Set ${step.agent.name}'s key to start a ${SESSION}.`;
      label = plan ? 'Machines' : 'Keys';
      act = onSignIn && (() => onSignIn(step.agent.id));
      break;
    }
    case 'machine-offline':
      text = `Bring ${step.machines.join(', ')} online to run ${harnessName(step.agent.harness)}, then start a ${SESSION}.`;
      label = 'Machines';
      act = onSignIn && (() => onSignIn(step.agent.id));
      break;
    default:
      text = `Start a ${SESSION}: pick a folder and send a first message.`;
      label = `New ${SESSION}`;
      act = onNewSession && (() => onNewSession(step.agent?.id));
  }
  return (
    <Notice kind="hint" className="next-step">
      <HintIcon />
      <span className="next-step-text">{text}</span>
      {act && (
        <Button kind="secondary" small className="next-step-go" onClick={act}>
          {label}
        </Button>
      )}
    </Notice>
  );
};
