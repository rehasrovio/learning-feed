import type { CardBody } from '@learning-feed/shared';
import {
  CheckYourself,
  KeyIdea,
  LabelledText,
  Paragraphs,
  RememberThis,
  TryIt,
} from './ReaderBlocks.js';

/**
 * A card. One written with the reader blocks (LF-60) opens with its Key idea, the point to
 * take away (LF-82), then the explanation as running text, the labelled Example and Why it
 * matters, Try it, Remember this, and the quick check in its own card. A card published
 * before them keeps its labelled Explanation, Example and Takeaway.
 */
export function CardBodyView({ body }: { readonly body: CardBody }) {
  if (body.keyIdea === undefined) return <ClassicCardBody body={body} />;
  return (
    <div className="reader__body">
      <KeyIdea text={body.keyIdea} />
      <Paragraphs text={body.explanation} />
      <LabelledText label="Example" text={body.example} />
      {body.whyItMatters === undefined ? null : (
        <LabelledText label="Why it matters" text={body.whyItMatters} />
      )}
      {body.tryIt === undefined ? null : <TryIt text={body.tryIt} />}
      <RememberThis text={body.takeaway} />
      {body.quickCheck === undefined ? null : <CheckYourself check={body.quickCheck} />}
    </div>
  );
}

function ClassicCardBody({ body }: { readonly body: CardBody }) {
  return (
    <div className="reader__body">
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
