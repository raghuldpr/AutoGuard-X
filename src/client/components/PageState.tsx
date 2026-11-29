import { Link } from 'react-router';

export function PageState({ title, detail, action }: {
  title: string;
  detail: string;
  action?: { to: string; label: string };
}) {
  return (
    <section className="container page-state">
      <h1>{title}</h1>
      <p>{detail}</p>
      {action && <Link className="button button-primary" to={action.to}>{action.label}</Link>}
    </section>
  );
}
