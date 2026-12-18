import { AvatarInitials } from "./avatar-initials";

interface AvatarStackPerson {
  name: string;
  initials?: string | null;
  color?: string | null;
  bg?: string | null;
}

export const AvatarStack = ({
  people,
  max = 4,
}: {
  people: AvatarStackPerson[];
  max?: number;
}) => {
  const visible = people.slice(0, max);
  const extra = people.length - visible.length;

  if (!people.length) return null;

  return (
    <div className="flex items-center" aria-label={`${people.length} integrantes del equipo`}>
      {visible.map((person, index) => (
        <span
          key={`${person.name}-${index}`}
          className="relative -ml-2 first:ml-0 rounded-full ring-2 ring-white dark:ring-slate-900"
          style={{ zIndex: visible.length - index }}>
          <AvatarInitials
            name={person.name}
            initials={person.initials}
            color={person.color}
            bg={person.bg}
            size="sm"
          />
        </span>
      ))}
      {extra > 0 ? (
        <span className="-ml-2 flex size-7 items-center justify-center rounded-full bg-crm-accent-muted text-[10px] font-semibold text-crm-accent-muted-foreground ring-2 ring-white dark:ring-slate-900">
          +{extra}
        </span>
      ) : null}
    </div>
  );
};
