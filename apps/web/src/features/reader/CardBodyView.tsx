import type { CardBody } from '@learning-feed/shared';
import { KeyIdea, Paragraphs, QuickCheckView, RememberThis, TryIt } from './ReaderBlocks.js';

/**
 * A card. One written with the reader blocks (LF-60) reads as the design: the explanation and
 * example as running text, then Key idea, Why it matters, Try it, and Remember this with the
 * quick check. A card published before them keeps its labelled Explanation, Example and
 * Takeaway.
 */
export function CardBodyView({ body }: { readonly body: CardBody }) {
  if (body.keyIdea === undefined) return <ClassicCardBody body={body} />;
  return (
    <div className="reader__body">
      <p className="reader__objective">{body.learningObjective}</p>
      <Paragraphs text={body.explanation} />
      <Paragraphs text={body.example} />
      <KeyIdea text={body.keyIdea} />
      {body.whyItMatters === undefined ? null : (
        <section>
          <h2 className="reader__subheading">Why it matters</h2>
          <Paragraphs text={body.whyItMatters} />
        </section>
      )}
      {body.tryIt === undefined ? null : <TryIt text={body.tryIt} />}
      <RememberThis text={body.takeaway}>
        {body.quickCheck === undefined ? null : <QuickCheckView check={body.quickCheck} />}
      </RememberThis>
    </div>
  );
}

function ClassicCardBody({ body }: { readonly body: CardBody }) {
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
