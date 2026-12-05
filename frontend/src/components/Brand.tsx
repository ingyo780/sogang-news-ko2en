/** Service wordmark; distinct from the university's official logo. */
type Props = {
  name?: string;
  showUniversity?: boolean;
};

export default function Brand({ name = "서강 Story", showUniversity = false }: Props) {
  return (
    <span className="brand-lockup">
      {showUniversity && <span className="brand-university">SOGANG UNIVERSITY</span>}
      <span className="brand-name">{name}</span>
    </span>
  );
}
