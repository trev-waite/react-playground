import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cardIndexForSlug } from "../lib/catalog";
import { useLiveCards } from "../lib/liveCatalog";
import { routeTitle } from "../lib/liveRoutes";
import { CatalogHeader, CatalogSearch } from "./deck/CatalogHeader";
import { categoryCounts, filterCatalog, type Category } from "./deck/catalogFilter";
import { CardDeck, type DeckView } from "./deck/CardDeck";
import { BackPill, ChromeBar, DeckChromeSlot, DeckPager, DeckViewButton, ThemeButton, ThemeCorner } from "./deck/DeckChrome";
import { HomeMark } from "./deck/HomeMark";
import { SearchDock } from "./deck/SearchDock";
import { useIsPhone } from "./deck/useDocumentScroll";
import { RefreshCatalogButton } from "./RefreshCatalogButton";
import { useTheme } from "./theme/theme";
import { prepareCode } from "./code/cardSource";
import { CodeError } from "./code/CodeError";
import { captionBarAround } from "./bar/captionLoan";
import { CodeSheet } from "./code/CodeSheet";
import { useCodeSheet } from "./code/useCodeSheet";
import styles from "./LivePage.module.css";

/**
 * Moves the URL to a card's page, or to the grid with `null`. Changing view
 * pushes, so Back returns to where the reader was; paging through cards
 * replaces, so Back never has to retrace a scroll.
 */
export type NavigateLive = (slug: string | null, how: "push" | "replace") => void;

type LivePageProps = {
  /** The card the URL names. It shows as a page; with none, or one not in the catalog, the grid shows. */
  slug: string | null;
  /** False while another view covers Live (the local studio). */
  active?: boolean;
  onNavigate: NavigateLive;
  /** Live owns the page (not the studio), so phones may scroll the document itself. */
  documentScroll?: boolean;
};

export function LivePage({ slug, active = true, onNavigate, documentScroll = false }: LivePageProps) {
  return (
    <main className={styles.page}>
      <LiveDeck slug={slug} active={active} onNavigate={onNavigate} documentScroll={documentScroll} />
    </main>
  );
}

function LiveDeck({ slug, active, onNavigate, documentScroll }: Required<LivePageProps>) {
  const catalog = useLiveCards();
  const [chosen, setChosen] = useState<Category[]>([]);
  const [query, setQuery] = useState("");
  const filterRef = useRef<HTMLButtonElement>(null);
  const matches = useMemo(() => filterCatalog(catalog, chosen, query), [catalog, chosen, query]);
  const counts = useMemo(() => categoryCounts(catalog, query), [catalog, query]);
  // A history entry or family deep link may point outside the current results.
  const outside = cardIndexForSlug(catalog, slug) >= 0 && cardIndexForSlug(matches, slug) < 0;
  const cards = outside ? catalog : matches;
  if (outside) {
    setChosen([]);
    setQuery("");
  }
  const slot = useContext(DeckChromeSlot);
  /** Phones dock the search at the bottom, where a thumb reaches it, with the view button beside it, and on a page's caption bar, unless a host has that. */
  const docked = useIsPhone();
  const handheld = docked && !slot;
  const theme = useTheme();
  const found = cardIndexForSlug(cards, slug);
  const view: DeckView = found >= 0 ? "page" : "grid";
  /** The page last shown, which the grid keeps raised and goes back to. */
  const [lastSlug, setLastSlug] = useState(slug);
  if (found >= 0 && slug !== lastSlug) setLastSlug(slug);
  const activeIndex = Math.max(0, found >= 0 ? found : cardIndexForSlug(cards, lastSlug));
  const card = cards[activeIndex];
  const sheet = useCodeSheet();
  const { code, failure } = sheet;
  const codeCard = code ? cards.find(each => each.slug === code.slug) : undefined;
  const onPage = (slug: string) => slug === card?.slug && view === "page" && active;
  const codeOpen = Boolean(code?.open && onPage(code.slug));
  // Leaving the card abandons a fetch for its code, so coming back never opens the sheet or the toast unasked.
  const leaveCard = useEffectEvent(() => sheet.abandon());
  useEffect(() => leaveCard(), [card?.slug, view, active]);

  /** Pages to a card: the reader stays in the page view, so the URL only follows. */
  function page(index: number) {
    const next = cards[index];
    if (next) onNavigate(next.slug, "replace");
  }

  /** Opens a card from the grid. */
  function open(index: number) {
    const next = cards[index];
    if (next) onNavigate(next.slug, "push");
  }

  const reopen = useEffectEvent(() => open(activeIndex));
  const title = routeTitle(active && view === "page" && card ? card : null);

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    if (view !== "grid" || !active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.repeat && !event.isComposing && !event.defaultPrevented) reopen();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, active]);

  if (!catalog.length) {
    return (
      <Status>
        No Live components yet.
        {import.meta.env.DEV && <RefreshCatalogButton className={styles.action} />}
      </Status>
    );
  }

  const showAll = () => onNavigate(null, "push");

  const viewButton = (
    <DeckViewButton
      view={view}
      title={card?.title}
      onToggle={() => (view === "grid" ? open(activeIndex) : showAll())}
    />
  );

  const search = (
    <CatalogSearch
      active={active && view === "grid"}
      docked={docked}
      chosen={chosen}
      counts={counts}
      query={query}
      filterRef={filterRef}
      onChoose={setChosen}
      onQuery={setQuery}
      onOpenFirst={() => open(0)}
    />
  );

  return (
    <div
      className={styles.deck}
      data-chrome={active && view === "page" ? card?.surface[theme].theme : undefined}
    >
      {slot ? (
        createPortal(viewButton, slot)
      ) : handheld ? null : (
        <ChromeBar>
          <BackPill>{viewButton}</BackPill>
          <ThemeButton />
        </ChromeBar>
      )}
      <DeckPager
        hidden={view === "grid"}
        index={activeIndex}
        count={cards.length}
        onStep={delta => page(activeIndex + delta)}
      />
      <p className={styles.srOnly} aria-live="polite">
        {view === "grid" ? `${cards.length} ${cards.length === 1 ? "component" : "components"}` : card?.title}
      </p>
      <CardDeck
        header={<CatalogHeader mark={handheld ? <HomeMark /> : undefined}>{handheld ? <ThemeCorner /> : docked ? null : search}</CatalogHeader>}
        dock={docked ? focus => (
          <SearchDock focus={focus} shown={active && view === "grid"} beside={handheld ? viewButton : undefined}>{search}</SearchDock>
        ) : undefined}
        dockRoom={docked ? DOCK_ROOM : undefined}
        empty={
          <Status>
            No matching components.
            <button
              className={styles.action}
              type="button"
              onClick={() => {
                setQuery("");
                setChosen([]);
                // This button goes with the empty grid. The search field would raise a phone's keyboard.
                filterRef.current?.focus({ preventScroll: true });
              }}
            >
              Clear filters
            </button>
          </Status>
        }
        cards={cards}
        view={view}
        activeIndex={activeIndex}
        listening={active}
        documentScroll={documentScroll}
        onActiveChange={page}
        onOpen={open}
        onShowCode={(index, trigger) => {
          const shown = cards[index];
          if (shown) sheet.show(shown, trigger);
        }}
        onPrepareCode={index => {
          const shown = cards[index];
          if (shown) prepareCode(shown);
        }}
        onShowAll={handheld ? showAll : undefined}
      />
      {code && codeCard ? (
        <CodeSheet
          card={codeCard}
          attempt={code.attempt}
          open={codeOpen}
          theme={codeCard.surface[theme].theme}
          onDismiss={sheet.abandon}
          onClose={sheet.closed}
          from={() => {
            const trigger = sheet.trigger();
            return trigger && captionBarAround(trigger);
          }}
        />
      ) : null}
      {failure && card && onPage(failure.slug) ? (
        <CodeError failure={failure} onRetry={() => sheet.retry(card)} onDismiss={sheet.dismiss} />
      ) : null}
    </div>
  );
}

/** What the docked search covers at the bottom of the screen, which the grid scrolls clear of. */
const DOCK_ROOM = "calc(var(--dock-height) + var(--dock-inset) + var(--safe-bottom))";

function Status({ children }: { children: ReactNode }) {
  return (
    <div className={styles.status} role="status">
      <p className={styles.message}>{children}</p>
    </div>
  );
}
