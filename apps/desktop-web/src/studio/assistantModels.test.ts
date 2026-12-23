import { describe, expect, it } from 'vitest';
import { modelGroups } from './assistantModels';
import { chapterSettingsMatch, type Document, type Model } from './types';
import { logicalText, sourceOffset } from './scriptText';

function row(model:string,displayName:string,effort:string):Model {
  return {model,displayName,hidden:false,isDefault:false,defaultReasoningEffort:effort,
    supportedReasoningEfforts:effort?[{reasoningEffort:effort}]:[]};
}
describe('provider catalog',()=>{
  it('uses only available Gemini IDs and retains models with no effort variant',()=>{
    const rows=modelGroups('agy',[
      row('gemini-4-neon-xhigh','Gemini Neon (XHigh)','xhigh'),
      row('gemini-4-neon-low','Gemini Neon (Low)','low'),
      row('gemini-pro-orchestrator','Orchestrator (Carbon)',''),
    ]);
    expect(rows[0].label).toBe('Gemini Neon');
    expect(rows[0].variants).toEqual([
      {model:'gemini-4-neon-low',effort:'low'}, {model:'gemini-4-neon-xhigh',effort:'xhigh'},
    ]);
    expect(rows[1].variants).toEqual([{model:'gemini-pro-orchestrator',effort:''}]);
  });
  it('retains the real Codex model ID for different efforts',()=>{
    const sol=row('gpt-6.2-sol','GPT-6.2 Sol','max');
    sol.supportedReasoningEfforts.push({reasoningEffort:'high'});
    expect(modelGroups('codex',[sol])[0].variants).toEqual([
      {model:sol.model,effort:'high'},{model:sol.model,effort:'max'},
    ]);
  });
});

it('maps UTF-16 editor positions back to exact mixed newline and emoji source',()=>{
  const source='A\r\n蓝😊\rC\nD';
  const logical=logicalText(source);
  expect(logical).toBe('A\n蓝😊\nC\nD');
  const from=logical.indexOf('蓝'),to=logical.indexOf('C');
  expect(source.slice(sourceOffset(source,from),sourceOffset(source,to))).toBe('蓝😊\r');
  expect(sourceOffset(source,logical.length)).toBe(source.length);
});

it('detects chapter settings that batch generation would replace',()=>{
  const parent:Document={text:'An introduction.',format:'plain',voice:'voice-a',language:'English',speed_milli:1000,
    options:{revision:'1',roles:{},cues:{}}};
  const chapter:Document={...parent,text:'[production: narration]\nThe second chapter.',format:'production_script'};
  expect(chapterSettingsMatch(parent,chapter)).toBe(true);
  expect(chapterSettingsMatch(parent,{...chapter,voice:'voice-b'})).toBe(false);
  expect(chapterSettingsMatch(parent,{...chapter,speed_milli:1200})).toBe(false);
});
