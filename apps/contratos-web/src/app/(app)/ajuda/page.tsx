import { Card, CardHeader, PageHeader } from '@nexmind/ui';

export const metadata = { title: 'Ajuda · NexContratos' };

export default function HelpPage() {
  return (
    <>
      <PageHeader
        title="Ajuda"
        description="Como usar o NexContratos e a quem recorrer quando algo não funcionar."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader title="Acesso e permissões" />
          <div className="space-y-2 p-5 text-sm text-fg-muted">
            <p>O menu mostra apenas o que o seu perfil permite abrir.</p>
            <p>
              Se precisar de uma permissão ou de acesso a outra unidade, peça ao administrador do
              seu órgão. Ele gerencia perfis em Administração.
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader title="Módulos em breve" />
          <div className="space-y-2 p-5 text-sm text-fg-muted">
            <p>
              Itens marcados como “Em breve” no menu ainda estão em desenvolvimento e não exibem
              dados.
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader title="Tema e acessibilidade" />
          <div className="space-y-2 p-5 text-sm text-fg-muted">
            <p>Escolha tema claro, escuro ou o do sistema no cabeçalho.</p>
            <p>
              Toda a navegação funciona pelo teclado. Use Tab para avançar e o atalho “Pular para o
              conteúdo” no início da página.
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader title="Suporte" />
          <div className="space-y-2 p-5 text-sm text-fg-muted">
            <p>
              Problemas técnicos devem ser informados ao administrador do órgão, que aciona o
              suporte NexMind.
            </p>
          </div>
        </Card>
      </div>
    </>
  );
}
