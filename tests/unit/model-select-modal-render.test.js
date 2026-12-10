// Regression: the v0.5.131 merge moved `applyQoderModelNames` into
// selectableModels.js and dropped this component's own import while the fork's
// call site stayed. Nothing failed at build time — the picker threw
// "ReferenceError: applyQoderModelNames is not defined" from its useMemo, which
// took down /dashboard/endpoint (it keeps both pickers mounted) and broke every
// other picker the moment it was opened.
//
// Rendered with react-dom/server: the test env is node, and the modal's effects
// (which do touch `document`) never run during SSR.
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { default: ModelSelectModal } = await import("../../src/shared/components/ModelSelectModal.js");

const noop = () => {};

const baseProps = {
  onClose: noop,
  onSelect: noop,
  activeProviders: [{ provider: "openai", isActive: true }],
};

const render = (props) =>
  renderToStaticMarkup(createElement(ModelSelectModal, { ...baseProps, ...props }));

describe("ModelSelectModal render", () => {
  it("renders closed without throwing", () => {
    // The endpoint page keeps both pickers mounted, so this render is what used
    // to crash the whole route.
    expect(() => render({ isOpen: false })).not.toThrow();
  });

  it("renders the standard-provider branch, which uses applyQoderModelNames", () => {
    // openai is a plain registry provider: its models come from
    // pickProviderCatalog() and go through applyQoderModelNames(). A missing
    // import throws ReferenceError right here.
    const html = render({ isOpen: true });
    expect(html).toContain("O3 Mini");
  });

  it("renders the custom-alias path of the same block", () => {
    // Aliases whose name equals the model id are shown even when the provider
    // has a catalog ("Add Model" pattern).
    const html = render({
      isOpen: true,
      modelAliases: { "house-gpt": "openai/house-gpt" },
    });
    expect(html).toContain("house-gpt");
  });
});
