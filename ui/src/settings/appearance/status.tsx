import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { Row, SubHead, Toggle } from "../kit";
import { STATUS_ITEMS } from "./data";

/** The Status bar section: one switch per item; off means the id sits in `look.statusHidden`. */
export function StatusSection() {
  const hidden = useStore((s) => s.look.statusHidden);

  const flip = (id: string, on: boolean): void => {
    const list = hidden ?? [];
    const next = on ? list.filter((x) => x !== id) : [...list.filter((x) => x !== id), id];
    setLook({ statusHidden: next });
  };

  return (
    <>
      <SubHead title="Status bar" />
      <Row label="Items" desc="The account control shows when you have 2 or more accounts.">
        <div class="v17st-sbgrid">
          {STATUS_ITEMS.map((item) => (
            <span key={item.id} class="v17st-sbi">
              <Toggle on={!(hidden ?? []).includes(item.id)} onChange={(on) => flip(item.id, on)} label={item.label} />
              {item.label}
            </span>
          ))}
        </div>
      </Row>
    </>
  );
}
