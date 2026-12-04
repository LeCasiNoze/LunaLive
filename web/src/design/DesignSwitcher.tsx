import * as React from "react";
import { DESIGNS, setDesign, useDesign } from "./designMode";
import "./designSwitcher.css";

export function DesignSwitcher() {
  const design = useDesign();
  const [open, setOpen] = React.useState(false);
  if (!design) return null;
  const current = DESIGNS.find((d) => d.id === design)!;

  return (
    <div className="llDesignSwitch" data-open={open ? "1" : "0"}>
      {open ? (
        <div className="llDesignSwitch__menu" role="menu">
          <div className="llDesignSwitch__kicker">Versions en essai</div>
          {DESIGNS.map((d) => (
            <button
              key={d.id}
              type="button"
              role="menuitemradio"
              aria-checked={d.id === design}
              className="llDesignSwitch__item"
              data-active={d.id === design ? "1" : "0"}
              data-swatch={d.id}
              onClick={() => {
                setDesign(d.id);
                setOpen(false);
              }}
            >
              <span className="llDesignSwitch__dot" />
              <span>
                <b>{d.name}</b>
                <small>{d.tagline}</small>
              </span>
            </button>
          ))}
          <button
            type="button"
            className="llDesignSwitch__item llDesignSwitch__item--off"
            onClick={() => setDesign(null)}
          >
            <span className="llDesignSwitch__dot" />
            <span>
              <b>Version actuelle</b>
              <small>Revenir au site tel qu'il est en ligne.</small>
            </span>
          </button>
        </div>
      ) : null}
      <button type="button" className="llDesignSwitch__pill" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="llDesignSwitch__dot" data-swatch={design} />
        {current.name}
        <span className="llDesignSwitch__chev">{open ? "▾" : "▴"}</span>
      </button>
    </div>
  );
}
