import type { AiTerms } from '@nexmind/contracts';
import { AI_TERMS_VERSION } from '@nexmind/database/ai';

/**
 * Termo de ciência que a administração do órgão aceita antes do primeiro envio ao provedor de IA.
 * Texto de referência: recomenda-se revisão jurídica antes do uso comercial.
 */
export const AI_TERMS: AiTerms = {
  version: AI_TERMS_VERSION,
  title: 'Termo de ciência do NexMind AI',
  paragraphs: [
    'O NexMind AI é uma ferramenta de apoio. Ele consulta, resume, sugere e redige minutas; não aprova, não paga, não publica, não assina e não pratica ato administrativo. A decisão é sempre do agente público competente.',
    'Para responder, trechos de documentos e dados de contratos aos quais a pessoa já tem acesso são enviados a um provedor de inteligência artificial contratado pela NexMind, em nível pago que não usa os dados para treinar modelos. O provedor pode processar os dados fora do Brasil.',
    'Documentos sigilosos nunca são enviados. Documentos restritos só são enviados se o órgão permitir nesta configuração e se a pessoa tiver acesso a eles. CPF é mascarado antes do envio.',
    'As respostas podem conter erros. Toda resposta indica as fontes usadas; afirmações sem fonte são marcadas. Informações devem ser conferidas nos registros e documentos originais antes de qualquer decisão.',
    'As conversas ficam guardadas pelo prazo de retenção definido pelo órgão e depois são apagadas. O registro de uso (quem, quando, funcionalidade, custo) não guarda o conteúdo das perguntas nem das respostas.',
    'O órgão define orçamento mensal e limites por pessoa. Ao atingir o limite, o serviço para até o mês seguinte ou até a revisão do limite.',
  ],
};
