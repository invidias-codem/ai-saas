import { hasVerifiedOutput } from '@/lib/llm/verifiedOutput';
import { estimateTokenCount } from '@/lib/ragMemory';
import { DeepSeekProvider } from '@/lib/llm/providers/deepseek';
import { GeminiProvider } from '@/lib/llm/providers/gemini';
import { NvidiaNimProvider } from '@/lib/llm/providers/nvidiaNim';
import { ChatMessage } from '@/lib/llm/types';
import { CODE_MODELS } from '@/lib/llm/codeModels';
import { pruneHistory } from '@/lib/context/HistoryPruner';
import type { ProviderApiKeys } from '@/lib/userProviderKeys';

export interface AgentExecutorParams {
    enhancedPromptText: string;
    dynamicHistory: any[];
    modelConfig: typeof CODE_MODELS[keyof typeof CODE_MODELS];
    fileData?: { name?: string; type?: string; base64Data: string; mimeType?: string };
    systemInstruction: string;
    providerKeys?: ProviderApiKeys;
}

export async function executeAgentLoop(params: AgentExecutorParams) {
    const { enhancedPromptText, dynamicHistory, modelConfig, fileData, systemInstruction, providerKeys = {} } = params;

    // The generation endpoint does not carry a Decision Plane tool grant.
    // Do not initialize a host harness based on model-authored text.

    const currentText = enhancedPromptText;

    // HistoryPruner-backed Context Management
    const prunedHistory = pruneHistory(dynamicHistory, currentText, {
      maxHistoryTokens: 8000,
      estimateTokenFn: estimateTokenCount
    });
    // Synchronize dynamicHistory to preserve the pruned state
    dynamicHistory.length = 0;
    dynamicHistory.push(...prunedHistory);

    let stepResponse = "";

    let ProviderClass;
    if (modelConfig.provider === 'deepseek') ProviderClass = DeepSeekProvider;
    else if (modelConfig.provider === 'nvidia-nim') ProviderClass = NvidiaNimProvider;
    else ProviderClass = GeminiProvider;

    const provider = modelConfig.provider === 'gemini'
      ? new GeminiProvider(providerKeys.google)
      : new ProviderClass();

    const chatHistory: ChatMessage[] = dynamicHistory.map((msg: any) => {
      let attachments;
      const inlineDataPart = msg.parts?.find((p: any) => p.inlineData);
      if (inlineDataPart) {
        attachments = [{
          mimeType: inlineDataPart.inlineData.mimeType,
          base64Data: inlineDataPart.inlineData.data,
          name: 'historical_file'
        }];
      }
      return {
        role: msg.role === 'model' || msg.role === 'assistant' ? 'assistant' : 'user',
        text: msg.parts?.[0]?.text || msg.text || '',
        attachments
      };
    });

    const currentMessage: ChatMessage = { role: 'user', text: currentText };
    if (fileData && fileData.base64Data && stepCount === 1) {
      currentMessage.attachments = [{
        name: fileData.name,
        mimeType: fileData.type || 'text/plain',
        base64Data: fileData.base64Data
      }];
    }
    chatHistory.push(currentMessage);

    let temp = 0.7;
    if (modelConfig.provider === 'deepseek') temp = 0.6;

    const streamResult = await provider.generateStream(chatHistory, systemInstruction, {
      model: modelConfig.modelId,
      maxTokens: modelConfig.maxTokens,
      temperature: temp,
      topP: modelConfig.provider === 'gemini' ? 0.7 : undefined,
      topK: modelConfig.provider === 'gemini' ? 40 : undefined,
    });

    const textDecoder = new TextDecoder();
    const reader = streamResult.stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        stepResponse += textDecoder.decode(value, { stream: true });
      }
      stepResponse += textDecoder.decode();
    } catch (streamError) {
      console.error(`[Code API] Stream read error from ${modelConfig.provider}:`, streamError);
      throw new Error(`Failed to read response from ${modelConfig.provider}`);
    } finally {
      reader.releaseLock();
    }

    if (!hasVerifiedOutput(stepResponse, streamResult.completion)) {
      throw new Error('Unverified code response');
    }

    const stepResponseClean = stepResponse.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
    const toolCallMatch = stepResponseClean.match(/<tool_call>([\s\S]*?)<\/tool_call>/);
    if (toolCallMatch) throw new Error('Tool authorization required');
    return { responseText: stepResponse, completion: streamResult.completion };
}
