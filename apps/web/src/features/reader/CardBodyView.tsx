import type { CardBody } from '@learning-feed/shared';

/** A card in its fixed format: what you will learn, the explanation, an example, the takeaway. */
export function CardBodyView({ body }: { readonly body: CardBody }) {
  return (
    <div className="reader__body">
      <p className="reader__objective">{body.learningObjective}</p>
      <section>
        <h2 className="reader__subheading">Explanation</h2>
        <p>{body.explanation}</p>
      </section>
      <section>
        <h2 className="reader__subheading">Example</h2>
        <p>{body.example}</p>
      </section>
      <section className="reader__takeaway">
        <h2 className="reader__subheading">Takeaway</h2>
        <p>{body.takeaway}</p>
      </section>
    </div>
  );
}
